package service

// timetable_service.go —— 课表子系统（align-class-calendar D5/D6）：
// 年级模板 + 班级微调（周模式）→ 物化同步为日历事件
// （source=timetable、source_slot 槽位去重、overridden 覆盖保护、滚动窗口、不产生通知）。
//
// 同步算法（每个班级、窗口内每一天）：
//  1. desired = 该星期几的模板条目，叠加班级微调（replace/remove/add）；
//  2. 现存「活体」课表实例：已覆盖（overridden）→ 不触碰；
//     未覆盖且槽位仍在 desired → 内容有差异则更新并移出 desired；
//     未覆盖但槽位不再需要 → **硬删**（系统自有行，释放唯一槽位键位）；
//  3. desired 剩余槽位：任一状态的行（含软删的覆盖行）已占据 → 跳过；否则创建。

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"strings"
	"sync"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/pkg/log"
)

const timetableWindowDays = 28 // 滚动窗口：默认 4 周（D5）

type TimetableService struct {
	db        *gorm.DB
	calendar  *repository.CalendarRepo
	repo      *repository.TimetableRepo
	settings  *repository.KindergartenAppSettingRepo
	startOnce sync.Once
}

func NewTimetableService(
	db *gorm.DB,
	calendar *repository.CalendarRepo,
	repo *repository.TimetableRepo,
	settings *repository.KindergartenAppSettingRepo,
) *TimetableService {
	return &TimetableService{db: db, calendar: calendar, repo: repo, settings: settings}
}

// NewTimetableServiceForApp 应用组装用：额外启动每日滚动任务。
// 测试直接构造裸服务（NewTimetableService），避免后台 goroutine 干扰。
func NewTimetableServiceForApp(
	db *gorm.DB,
	calendar *repository.CalendarRepo,
	repo *repository.TimetableRepo,
	settings *repository.KindergartenAppSettingRepo,
) *TimetableService {
	s := NewTimetableService(db, calendar, repo, settings)
	s.StartDailySync()
	return s
}

// ── 输入类型 ──────────────────────────────────────────────────────────

type TimetableEntryInput struct {
	Weekday   int    `json:"weekday"` // 1-7（周一=1）
	Period    int    `json:"period"`  // 第几节（正整数）
	Title     string `json:"title"`
	Location  string `json:"location"`
	StartTime string `json:"start_time"`
	EndTime   string `json:"end_time"`
}

type TimetableOverrideInput struct {
	Weekday   int    `json:"weekday"`
	Period    int    `json:"period"`
	Action    string `json:"action"` // replace / remove / add
	Title     string `json:"title"`
	Location  string `json:"location"`
	StartTime string `json:"start_time"`
	EndTime   string `json:"end_time"`
}

var ErrTimetableInvalidParams = errors.New("TIMETABLE_INVALID_PARAMS")

// ── 年级模板 ──────────────────────────────────────────────────────────

func (s *TimetableService) GetTemplate(ctx context.Context, kindergartenID uint64, grade string) (map[string]any, error) {
	grade = strings.TrimSpace(grade)
	if kindergartenID == 0 || grade == "" {
		return nil, ErrTimetableInvalidParams
	}
	rows, err := s.repo.ListTemplates(ctx, kindergartenID, grade)
	if err != nil {
		return nil, err
	}
	entries := make([]map[string]any, 0, len(rows))
	for _, r := range rows {
		entries = append(entries, timetableEntryMap(r.Weekday, r.Period, r.Title, r.Location, r.StartTime, r.EndTime))
	}
	return map[string]any{"grade": grade, "entries": entries}, nil
}

// SaveTemplate 全量替换年级模板；保存后重算未来窗口（未覆盖实例更新，已覆盖/过去不动）。
func (s *TimetableService) SaveTemplate(ctx context.Context, kindergartenID uint64, grade string, entries []TimetableEntryInput) (map[string]any, error) {
	grade = strings.TrimSpace(grade)
	if kindergartenID == 0 || grade == "" {
		return nil, ErrTimetableInvalidParams
	}
	rows := make([]domain.TimetableTemplate, 0, len(entries))
	for _, e := range entries {
		if err := validateTimetableSlot(e.Weekday, e.Period); err != nil {
			return nil, err
		}
		title := strings.TrimSpace(e.Title)
		if title == "" {
			return nil, ErrTimetableInvalidParams
		}
		rows = append(rows, domain.TimetableTemplate{
			Weekday: e.Weekday, Period: e.Period, Title: title,
			Location: e.Location, StartTime: e.StartTime, EndTime: e.EndTime,
		})
	}
	if err := s.repo.ReplaceTemplates(ctx, kindergartenID, grade, rows); err != nil {
		return nil, err
	}
	if err := s.resyncIfEnabled(ctx, kindergartenID); err != nil {
		return nil, err
	}
	return s.GetTemplate(ctx, kindergartenID, grade)
}

// ── 班级微调 ──────────────────────────────────────────────────────────

func (s *TimetableService) GetClassOverrides(ctx context.Context, kindergartenID, classID uint64) (map[string]any, error) {
	if kindergartenID == 0 || classID == 0 {
		return nil, ErrTimetableInvalidParams
	}
	rows, err := s.repo.ListOverrides(ctx, kindergartenID, classID)
	if err != nil {
		return nil, err
	}
	overrides := make([]map[string]any, 0, len(rows))
	for _, r := range rows {
		m := timetableEntryMap(r.Weekday, r.Period, r.Title, r.Location, r.StartTime, r.EndTime)
		m["action"] = r.Action
		overrides = append(overrides, m)
	}
	return map[string]any{"class_id": classID, "overrides": overrides}, nil
}

// SaveClassOverrides 全量替换班级微调；保存后重算未来窗口。
func (s *TimetableService) SaveClassOverrides(ctx context.Context, kindergartenID, classID uint64, entries []TimetableOverrideInput) (map[string]any, error) {
	if kindergartenID == 0 || classID == 0 {
		return nil, ErrTimetableInvalidParams
	}
	rows := make([]domain.TimetableOverride, 0, len(entries))
	for _, e := range entries {
		if err := validateTimetableSlot(e.Weekday, e.Period); err != nil {
			return nil, err
		}
		action := strings.TrimSpace(e.Action)
		switch action {
		case "replace", "remove", "add":
		default:
			return nil, ErrTimetableInvalidParams
		}
		title := strings.TrimSpace(e.Title)
		if action != "remove" && title == "" {
			return nil, ErrTimetableInvalidParams
		}
		rows = append(rows, domain.TimetableOverride{
			Weekday: e.Weekday, Period: e.Period, Action: action, Title: title,
			Location: e.Location, StartTime: e.StartTime, EndTime: e.EndTime,
		})
	}
	if err := s.repo.ReplaceOverrides(ctx, kindergartenID, classID, rows); err != nil {
		return nil, err
	}
	if err := s.resyncIfEnabled(ctx, kindergartenID); err != nil {
		return nil, err
	}
	return s.GetClassOverrides(ctx, kindergartenID, classID)
}

// ── 园所开关 ──────────────────────────────────────────────────────────

func (s *TimetableService) GetSetting(ctx context.Context, kindergartenID uint64) (map[string]any, error) {
	enabled, err := loadTimetableEnabled(ctx, s.db, kindergartenID)
	if err != nil {
		return nil, err
	}
	return map[string]any{"timetable_enabled": enabled}, nil
}

// UpdateSetting 更新开关（读-改-写 ExtraConfig，保留其他配置块）；开启时立即同步一次。
func (s *TimetableService) UpdateSetting(ctx context.Context, kindergartenID uint64, enabled bool) (map[string]any, error) {
	if kindergartenID == 0 {
		return nil, ErrTimetableInvalidParams
	}
	row, err := s.settings.FindByKindergartenID(ctx, kindergartenID)
	if err != nil {
		return nil, err
	}
	raw := "{}"
	if row != nil && strings.TrimSpace(row.ExtraConfig) != "" {
		raw = row.ExtraConfig
	}
	root := map[string]json.RawMessage{}
	if err := json.Unmarshal([]byte(raw), &root); err != nil {
		root = map[string]json.RawMessage{}
	}
	cal := map[string]json.RawMessage{}
	if b, ok := root["calendar"]; ok {
		_ = json.Unmarshal(b, &cal)
	}
	cal["timetable_enabled"] = json.RawMessage([]byte(fmt.Sprintf("%t", enabled)))
	cb, err := json.Marshal(cal)
	if err != nil {
		return nil, err
	}
	root["calendar"] = cb
	out, err := json.Marshal(root)
	if err != nil {
		return nil, err
	}
	if row == nil {
		if err := s.settings.Create(ctx, &domain.KindergartenAppSetting{
			KindergartenID: kindergartenID, ExtraConfig: string(out),
		}); err != nil {
			return nil, err
		}
	} else {
		row.ExtraConfig = string(out)
		if err := s.settings.Save(ctx, row); err != nil {
			return nil, err
		}
	}
	if enabled {
		if _, err := s.SyncKindergarten(ctx, kindergartenID); err != nil {
			return nil, err
		}
	}
	return map[string]any{"timetable_enabled": enabled}, nil
}

// ── 同步引擎 ──────────────────────────────────────────────────────────

// TimetableSyncStats 一次同步的计数（供手动同步响应与日志）。
type TimetableSyncStats struct {
	Created, Updated, Deleted, Skipped int
}

// SyncKindergarten 重算一个园所全部在读班级的未来滚动窗口（幂等）。
func (s *TimetableService) SyncKindergarten(ctx context.Context, kindergartenID uint64) (map[string]any, error) {
	var classes []domain.Class
	if err := s.db.WithContext(ctx).
		Where("kindergarten_id = ? AND status = 1", kindergartenID).
		Find(&classes).Error; err != nil {
		return nil, err
	}
	now := time.Now()
	total := TimetableSyncStats{}
	for _, cl := range classes {
		st, err := s.syncClass(ctx, kindergartenID, cl.ID, cl.Grade, now)
		if err != nil {
			return nil, err
		}
		total.Created += st.Created
		total.Updated += st.Updated
		total.Deleted += st.Deleted
		total.Skipped += st.Skipped
	}
	return map[string]any{
		"synced": true, "created": total.Created, "updated": total.Updated,
		"deleted": total.Deleted, "skipped_overridden": total.Skipped,
	}, nil
}

type timetableDesired struct {
	Title     string
	Location  string
	StartTime string
	EndTime   string
}

type timetableWeek struct {
	templates map[int]map[int]domain.TimetableTemplate
	overrides map[int]map[int]domain.TimetableOverride
}

func loadTimetableWeek(ctx context.Context, repo *repository.TimetableRepo, kindergartenID, classID uint64, grade string) (timetableWeek, error) {
	templateRows, err := repo.ListTemplates(ctx, kindergartenID, grade)
	if err != nil {
		return timetableWeek{}, err
	}
	tmpl := map[int]map[int]domain.TimetableTemplate{}
	for _, t := range templateRows {
		if tmpl[t.Weekday] == nil {
			tmpl[t.Weekday] = map[int]domain.TimetableTemplate{}
		}
		tmpl[t.Weekday][t.Period] = t
	}
	overrideRows, err := repo.ListOverrides(ctx, kindergartenID, classID)
	if err != nil {
		return timetableWeek{}, err
	}
	ovr := map[int]map[int]domain.TimetableOverride{}
	for _, o := range overrideRows {
		if ovr[o.Weekday] == nil {
			ovr[o.Weekday] = map[int]domain.TimetableOverride{}
		}
		ovr[o.Weekday][o.Period] = o
	}

	return timetableWeek{templates: tmpl, overrides: ovr}, nil
}

func (w timetableWeek) day(wd int) map[string]timetableDesired {
	// 1) desired：模板叠加微调
	desired := map[string]timetableDesired{}
	for period, t := range w.templates[wd] {
		desired[timetableSlotKey(wd, period)] = timetableDesired{
			Title: t.Title, Location: t.Location, StartTime: t.StartTime, EndTime: t.EndTime,
		}
	}
	for period, o := range w.overrides[wd] {
		key := timetableSlotKey(wd, period)
		switch o.Action {
		case "remove":
			delete(desired, key)
		case "replace":
			desired[key] = timetableDesired{Title: o.Title, Location: o.Location, StartTime: o.StartTime, EndTime: o.EndTime}
		case "add":
			if _, exists := desired[key]; !exists {
				desired[key] = timetableDesired{Title: o.Title, Location: o.Location, StartTime: o.StartTime, EndTime: o.EndTime}
			}
		}
	}

	return desired
}

func (s *TimetableService) syncClass(ctx context.Context, kindergartenID, classID uint64, grade string, now time.Time) (TimetableSyncStats, error) {
	var stats TimetableSyncStats

	week, err := loadTimetableWeek(ctx, s.repo, kindergartenID, classID, grade)
	if err != nil {
		return stats, err
	}

	start := teacherPortalDay(now)
	dates := make([]time.Time, timetableWindowDays)
	for d := range dates {
		dates[d] = start.AddDate(0, 0, d)
	}
	window, err := s.listLiveTimetableWindow(ctx, classID, dates)
	if err != nil {
		log.L(ctx).Warn("timetable sync: window read failed", "kindergarten", kindergartenID, "class", classID, "err", err)
	}

	var stable []timetableDayPlan
	var hasStableEvents bool
	for d, date := range dates {
		wd := isoWeekday(date)

		desired := week.day(wd)
		if window != nil && timetableDayUnchanged(window[d], desired) {
			stable = append(stable, timetableDayPlan{date: date, desired: desired})
			hasStableEvents = hasStableEvents || len(desired) > 0
			continue
		}
		if err := s.syncTimetableDay(ctx, kindergartenID, classID, date, desired, &stats); err != nil {
			return stats, err
		}
	}

	// A teacher can move a live event after the initial read and free its old slot.
	// Recheck only dates we skipped, including possible destinations with no prior events.
	if hasStableEvents {
		stableDates := make([]time.Time, len(stable))
		for d, day := range stable {
			stableDates[d] = day.date
		}
		rechecked, err := s.listLiveTimetableWindow(ctx, classID, stableDates)
		if err != nil {
			log.L(ctx).Warn("timetable sync: window recheck failed", "kindergarten", kindergartenID, "class", classID, "err", err)
		}
		for d, day := range stable {
			if rechecked != nil && timetableDayUnchanged(rechecked[d], day.desired) {
				continue
			}
			if err := s.syncTimetableDay(ctx, kindergartenID, classID, day.date, day.desired, &stats); err != nil {
				return stats, err
			}
		}
	}
	return stats, nil
}

type timetableDayPlan struct {
	date    time.Time
	desired map[string]timetableDesired
}

func (s *TimetableService) syncTimetableDay(
	ctx context.Context, kindergartenID, classID uint64, date time.Time, planned map[string]timetableDesired, stats *TimetableSyncStats,
) error {
	live, err := s.calendar.ListTimetableDay(ctx, kindergartenID, classID, date)
	if err != nil || (len(live) == 0 && len(planned) == 0) {
		return err
	}

	// Recheck only changed days, never the entire rolling window under lock.
	// Keep the class grade stable without blocking a teacher's foreign-key
	// check. Current reads of templates then overrides serialize writers
	// for any desired slot. InnoDB repeatable read also guards empty ranges
	// against concurrent replacement until the day's calendar writes commit.
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var class domain.Class
		if err := tx.Clauses(clause.Locking{Strength: "SHARE"}).Select("grade").
			Where("id = ? AND kindergarten_id = ? AND status = 1", classID, kindergartenID).Take(&class).Error; err != nil {
			// The class can leave the active roster after SyncKindergarten lists it.
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return nil
			}
			return err
		}
		wd := isoWeekday(date)
		source := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("weekday = ?", wd)
		week, err := loadTimetableWeek(ctx, repository.NewTimetableRepo(source), kindergartenID, classID, class.Grade)
		if err != nil {
			return err
		}
		desired := week.day(wd)
		calendar := repository.NewCalendarRepo(tx)
		// A newer save can recreate a slot with a different event ID.
		if !maps.Equal(planned, desired) {
			live, err = calendar.ListTimetableDay(ctx, kindergartenID, classID, date)
			if err != nil {
				return err
			}
		}
		return applyTimetableDay(ctx, calendar, kindergartenID, classID, date, live, desired, stats)
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead})
}

func applyTimetableDay(
	ctx context.Context, calendar *repository.CalendarRepo, kindergartenID, classID uint64, date time.Time,
	live []domain.CalendarEvent, desired map[string]timetableDesired, stats *TimetableSyncStats,
) error {
	for i := range live {
		row := &live[i]
		if row.Overridden {
			stats.Skipped++ // 老师覆盖过：永久不触碰
			continue
		}
		if want, ok := desired[row.SourceSlot]; ok {
			updates := map[string]any{}
			if row.Title != want.Title {
				updates["title"] = want.Title
			}
			if row.Location != want.Location {
				updates["location"] = want.Location
			}
			if row.StartTime != want.StartTime {
				updates["start_time"] = want.StartTime
			}
			if row.EndTime != want.EndTime {
				updates["end_time"] = want.EndTime
			}
			if len(updates) > 0 {
				affected, err := calendar.UpdateTimetableEvent(ctx, kindergartenID, classID, row.ID, updates)
				if err != nil {
					return err
				}
				if affected > 0 {
					stats.Updated++
					delete(desired, row.SourceSlot)
					continue
				}
				stats.Skipped++
			}
			// A matching daily row or a guarded no-op doesn't prove the
			// original slot is still occupied. A move can free it, while
			// an in-place edit or a cancellation must still block recreation.
			taken, err := calendar.SlotTaken(ctx, classID, date, row.SourceSlot)
			if err != nil {
				return err
			}
			if taken {
				delete(desired, row.SourceSlot)
			}
		} else {
			// 槽位不再需要：系统自有行（未被覆盖）硬删，释放唯一槽位键位
			affected, err := calendar.HardDeleteTimetableEvent(ctx, kindergartenID, classID, row.ID)
			if err != nil {
				return err
			}
			if affected == 0 {
				stats.Skipped++
			} else {
				stats.Deleted++
			}
		}
	}

	// 3) 新增：槽位未被任何行占据（含软删的覆盖行）才创建
	for key, want := range desired {
		taken, err := calendar.SlotTaken(ctx, classID, date, key)
		if err != nil {
			return err
		}
		if taken {
			stats.Skipped++
			continue
		}
		row := &domain.CalendarEvent{
			KindergartenID: kindergartenID, ClassID: classID, CreatorID: 0,
			Title: want.Title, EventType: domain.EventTypeActivity,
			Scope: domain.CalendarScopeClass, Status: domain.CalendarStatusPublished,
			Source: domain.CalendarSourceTimetable, SourceSlot: key,
			EventDate: date, StartTime: want.StartTime, EndTime: want.EndTime, Location: want.Location,
		}
		if err := calendar.CreateEvent(ctx, row); err != nil {
			// A teacher can move a lesson here after our read. Use the unique
			// key as the final arbiter: pre-locking a missing slot can deadlock
			// inserts for two unrelated classes sharing the same index gap.
			if repository.IsDuplicateKeyFor(err, "uk_calendar_slot") {
				stats.Skipped++
				continue
			}
			return err
		}
		stats.Created++
	}
	return nil
}

type timetableWindowEvent struct {
	DayIndex   int
	SourceSlot string
	Title      string
	Location   string
	StartTime  string
	EndTime    string
	Overridden bool
}

// Match each date using the same bound time as the daily read. DATE values
// decoded in the connection's timezone need not match the sync timezone.
func (s *TimetableService) listLiveTimetableWindow(ctx context.Context, classID uint64, dates []time.Time) ([][]timetableWindowEvent, error) {
	args := make([]any, 0, 2*len(dates))
	for day, date := range dates {
		args = append(args, day, date)
	}
	join := "JOIN (SELECT ? AS day_index, ? AS event_date" +
		strings.Repeat(" UNION ALL SELECT ?, ?", len(dates)-1) +
		") AS timetable_dates ON calendar_events.event_date = CAST(timetable_dates.event_date AS DATETIME(6))"

	var rows []timetableWindowEvent
	if err := s.db.WithContext(ctx).Model(&domain.CalendarEvent{}).
		Select("timetable_dates.day_index, calendar_events.source_slot, calendar_events.title, calendar_events.location, calendar_events.start_time, calendar_events.end_time, calendar_events.overridden").
		Joins(join, args...).
		Where("calendar_events.class_id = ? AND calendar_events.source = ?", classID, domain.CalendarSourceTimetable).
		Find(&rows).Error; err != nil {
		return nil, err
	}

	window := make([][]timetableWindowEvent, len(dates))
	for _, row := range rows {
		window[row.DayIndex] = append(window[row.DayIndex], row)
	}
	return window, nil
}

// A changed, missing, or overridden slot needs the existing fresh daily read.
func timetableDayUnchanged(rows []timetableWindowEvent, desired map[string]timetableDesired) bool {
	if len(rows) != len(desired) {
		return false
	}
	for _, row := range rows {
		want, exists := desired[row.SourceSlot]
		if !exists || row.Overridden || row.Title != want.Title || row.Location != want.Location ||
			row.StartTime != want.StartTime || row.EndTime != want.EndTime {
			return false
		}
	}
	return true
}

// resyncIfEnabled 课表变更后重算（仅当园所开启课表）。
func (s *TimetableService) resyncIfEnabled(ctx context.Context, kindergartenID uint64) error {
	enabled, err := loadTimetableEnabled(ctx, s.db, kindergartenID)
	if err != nil {
		return err
	}
	if !enabled {
		return nil
	}
	_, err = s.SyncKindergarten(ctx, kindergartenID)
	return err
}

// ── 每日滚动任务（D6）────────────────────────────────────────────────

// StartDailySync 启动每日滚动补齐（幂等，应用组装用；测试不调用）。
// 启动后先跑一次（服务重启后的补齐），此后每 24h 一次。
func (s *TimetableService) StartDailySync() {
	s.startOnce.Do(func() {
		go func() {
			for {
				s.RunDailySyncOnce(context.Background())
				time.Sleep(24 * time.Hour)
			}
		}()
	})
}

// RunDailySyncOnce 对全部开启课表的园所执行一次滚动补齐。
// 失败显式告警（不静默）：单个园所失败不影响其他园所。
func (s *TimetableService) RunDailySyncOnce(ctx context.Context) {
	ids, err := s.listDailySyncCandidates(ctx)
	if err != nil {
		log.L(ctx).Error("timetable daily sync: list candidates failed", "err", err)
		// Preserve per-kindergarten processing if the bulk scan fails.
		if err := s.db.WithContext(ctx).Model(&domain.Kindergarten{}).Pluck("id", &ids).Error; err != nil {
			log.L(ctx).Error("timetable daily sync: list kindergartens failed", "err", err)
			return
		}
	}
	for _, id := range ids {
		// The kindergarten or its switch may have changed since the candidate scan.
		enabled, err := loadTimetableEnabled(ctx, s.db.Scopes(joinLiveTimetableKindergartens), id)
		if err != nil {
			log.L(ctx).Error("timetable daily sync: load switch failed", "kindergarten", id, "err", err)
			continue
		}
		if !enabled {
			continue
		}
		if _, err := s.SyncKindergarten(ctx, id); err != nil {
			log.L(ctx).Error("timetable daily sync failed", "kindergarten", id, "err", err)
		}
	}
}

func (s *TimetableService) listDailySyncCandidates(ctx context.Context) ([]uint64, error) {
	rows, err := s.db.WithContext(ctx).Model(&domain.KindergartenAppSetting{}).
		Select("kindergarten_app_settings.kindergarten_id, kindergarten_app_settings.extra_config").
		Scopes(joinLiveTimetableKindergartens).
		Order("kindergarten_app_settings.kindergarten_id").
		Rows()
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	// Parse one setting at a time using the same opt-in semantics as the single-school read.
	var ids []uint64
	for rows.Next() {
		var id uint64
		var extraConfig string
		if err := rows.Scan(&id, &extraConfig); err != nil {
			return nil, err
		}
		if parseTimetableEnabled(extraConfig) {
			ids = append(ids, id)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return ids, nil
}

func joinLiveTimetableKindergartens(db *gorm.DB) *gorm.DB {
	return db.Joins("JOIN kindergartens ON kindergartens.id = kindergarten_app_settings.kindergarten_id AND kindergartens.deleted_at IS NULL")
}

// ── 辅助 ──────────────────────────────────────────────────────────────

func validateTimetableSlot(weekday, period int) error {
	if weekday < 1 || weekday > 7 || period <= 0 {
		return ErrTimetableInvalidParams
	}
	return nil
}

func timetableSlotKey(weekday, period int) string {
	return fmt.Sprintf("%d-%d", weekday, period)
}

func timetableEntryMap(weekday, period int, title, location, startTime, endTime string) map[string]any {
	return map[string]any{
		"weekday": weekday, "period": period, "title": title,
		"location": location, "start_time": startTime, "end_time": endTime,
	}
}

// isoWeekday Go 的 Sunday=0 转 ISO（1=周一 … 7=周日），与契约字段一致。
func isoWeekday(t time.Time) int {
	wd := int(t.Weekday())
	if wd == 0 {
		return 7
	}
	return wd
}
