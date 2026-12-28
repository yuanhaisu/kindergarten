package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

var (
	ErrHealthCheckNotFound            = errors.New("HEALTH_CHECK_NOT_FOUND")
	ErrHealthCheckAlreadyDone         = errors.New("HEALTH_CHECK_ALREADY_COMPLETED")
	ErrHealthCheckInvalidItem         = errors.New("HEALTH_CHECK_INVALID_ITEM")
	ErrHealthCheckMediaInvalid        = errors.New("HEALTH_CHECK_MEDIA_INVALID")
	ErrHealthCheckTemperatureRequired = errors.New("HEALTH_CHECK_TEMPERATURE_REQUIRED")
	ErrHealthCheckBatchInvalid        = errors.New("HEALTH_CHECK_BATCH_INVALID")
	ErrHealthCheckBatchKeyConflict    = errors.New("HEALTH_CHECK_BATCH_KEY_CONFLICT")
	ErrHealthCheckQueueItemNotFound   = errors.New("HEALTH_CHECK_QUEUE_ITEM_NOT_FOUND")
	ErrHealthCheckDataConflict        = errors.New("HEALTH_CHECK_DATA_CONFLICT")
)

type HealthCheckService struct {
	db       *gorm.DB
	hc       *repository.HealthCheckRepo
	msgRepo  *repository.MessageRepo
	fileRepo *repository.FileRepo
	policy   HealthPolicyProvider
}

func NewHealthCheckService(db *gorm.DB, hc *repository.HealthCheckRepo, msgRepo *repository.MessageRepo, fileRepo *repository.FileRepo, policy HealthPolicyProvider) *HealthCheckService {
	return &HealthCheckService{db: db, hc: hc, msgRepo: msgRepo, fileRepo: fileRepo, policy: policy}
}

// 专属小程序按每次请求的任教关系读取，不把小程序的限制带入后台和共享版。
func (s *HealthCheckService) visibleChecks(ctx context.Context) *repository.HealthCheckRepo {
	if m, ok := sessionFrom(ctx); ok {
		return s.hc.ForTeacher(m.uid)
	}
	return s.hc
}

// ==================== Queue ====================

type HealthCheckQueueItem struct {
	ID             uint64 `json:"id"`
	PickupRecordID uint64 `json:"pickup_record_id"`
	StudentID      uint64 `json:"student_id"`
	StudentName    string `json:"student_name"`
	ClassName      string `json:"class_name"`
	ClassID        uint64 `json:"class_id"`
	CheckStatus    int8   `json:"check_status"`
	OverallStatus  int8   `json:"overall_status"`
	PickupTime     string `json:"pickup_time"`
	Avatar         string `json:"avatar"`
}

func (s *HealthCheckService) GetQueue(ctx context.Context, kgID uint64, classID *uint64, date string) ([]HealthCheckQueueItem, error) {
	rows, err := s.visibleChecks(ctx).ListQueue(ctx, kgID, classID, date)
	if err != nil {
		return nil, err
	}
	items := make([]HealthCheckQueueItem, 0, len(rows))
	for _, r := range rows {
		items = append(items, HealthCheckQueueItem{
			ID: r.ID, PickupRecordID: r.PickupRecordID,
			StudentID: r.StudentID, StudentName: r.StudentName,
			ClassName: r.ClassName, ClassID: r.ClassID,
			CheckStatus: r.CheckStatus, OverallStatus: r.OverallStatus,
			PickupTime: r.PickupTime, Avatar: r.Avatar,
		})
	}
	return items, nil
}

// HealthCheckQueueResult 医生队列 + 当前园所体温策略。
// 策略与队列同一次下发，避免页面出现「策略已改但仍是旧值」。
type HealthCheckQueueResult struct {
	List   []HealthCheckQueueItem `json:"list"`
	Policy HealthPolicy           `json:"policy"`
}

func (s *HealthCheckService) GetQueueWithPolicy(ctx context.Context, kgID uint64, classID *uint64, date string) (*HealthCheckQueueResult, error) {
	items, err := s.GetQueue(ctx, kgID, classID, date)
	if err != nil {
		return nil, err
	}
	policy, err := s.policy.GetHealthPolicy(ctx, kgID)
	if err != nil {
		return nil, err
	}
	return &HealthCheckQueueResult{List: items, Policy: policy}, nil
}

// EnsureCheckByPickupRecordID 为 LEFT JOIN 队列中的 null 晨检行前向创建 pending 记录。
// 照片关联早于结论提交时也需要稳定 check_id，因此按 pickup_record_id 幂等。
func (s *HealthCheckService) EnsureCheckByPickupRecordID(ctx context.Context, kgID, doctorID uint64, date string, pickupRecordID uint64) (*domain.MorningHealthCheck, error) {
	if _, err := time.Parse("2006-01-02", date); err != nil || pickupRecordID == 0 {
		return nil, fmt.Errorf("%w: date 或 pickup_record_id 无效", ErrHealthCheckBatchInvalid)
	}
	rows, err := s.visibleChecks(ctx).ListQueue(ctx, kgID, nil, date)
	if err != nil {
		return nil, err
	}
	var queueRow *repository.HealthCheckQueueRow
	for i := range rows {
		if rows[i].PickupRecordID == pickupRecordID {
			queueRow = &rows[i]
			break
		}
	}
	if queueRow == nil {
		return nil, ErrHealthCheckQueueItemNotFound
	}
	if err := selectWriteTarget(ctx, doctorID, kgID, queueRow.ClassID, queueRow.StudentID, domain.ClientRoleTeacher); err != nil {
		return nil, err
	}

	existing, err := s.hc.FindByPickupRecordIDUnscoped(ctx, pickupRecordID)
	if err != nil {
		return nil, err
	}
	if existing != nil {
		if existing.DeletedAt.Valid || existing.KindergartenID != kgID || existing.StudentID != queueRow.StudentID || existing.ClassID != queueRow.ClassID || !healthCheckDateMatches(existing.Date, date) {
			return nil, ErrHealthCheckDataConflict
		}
		return existing, nil
	}

	created := &domain.MorningHealthCheck{
		KindergartenID: kgID,
		ClassID:        queueRow.ClassID,
		StudentID:      queueRow.StudentID,
		PickupRecordID: pickupRecordID,
		Date:           date,
		CheckStatus:    domain.HealthCheckPending,
		OperatorID:     &doctorID,
	}
	if err := s.hc.Create(ctx, created); err != nil {
		existing, findErr := s.hc.FindByPickupRecordIDUnscoped(ctx, pickupRecordID)
		if findErr != nil {
			return nil, findErr
		}
		if existing == nil || existing.DeletedAt.Valid || existing.KindergartenID != kgID || existing.StudentID != queueRow.StudentID || existing.ClassID != queueRow.ClassID || !healthCheckDateMatches(existing.Date, date) {
			return nil, ErrHealthCheckDataConflict
		}
		return existing, nil
	}
	return created, nil
}

// ==================== Submit ====================

type SubmitHealthCheckReq struct {
	Temperature   *float64 `json:"temperature"`
	ThroatStatus  *int8    `json:"throat_status"`
	HandStatus    *int8    `json:"hand_status"`
	MouthStatus   *int8    `json:"mouth_status"`
	EyeStatus     *int8    `json:"eye_status"`
	SkinStatus    *int8    `json:"skin_status"`
	OverallStatus int8     `json:"overall_status"`
	IsIsolated    *bool    `json:"is_isolated"`
	Remark        string   `json:"remark"`
	Skip          *bool    `json:"skip"` // true = 标记为未到园
}

// HealthCheckSubmitResult 提交结果：晨检详情 + 家长通知投递情况。
// 嵌入详情保持响应顶层字段不变，只增两个通知计数。
type HealthCheckSubmitResult struct {
	*HealthCheckDetail
	NotifiedCount     int `json:"notified_count"`
	NotifyFailedCount int `json:"notify_failed_count"`
}

type HealthCheckDetail struct {
	ID             uint64      `json:"id"`
	PickupRecordID uint64      `json:"pickup_record_id"`
	StudentID      uint64      `json:"student_id"`
	StudentName    string      `json:"student_name"`
	ClassName      string      `json:"class_name"`
	CheckStatus    int8        `json:"check_status"`
	Temperature    *float64    `json:"temperature"`
	ThroatStatus   int8        `json:"throat_status"`
	HandStatus     int8        `json:"hand_status"`
	MouthStatus    int8        `json:"mouth_status"`
	EyeStatus      int8        `json:"eye_status"`
	SkinStatus     int8        `json:"skin_status"`
	OverallStatus  int8        `json:"overall_status"`
	IsIsolated     bool        `json:"is_isolated"`
	SymptomTags    string      `json:"symptom_tags"`
	Remark         string      `json:"remark"`
	Media          []MediaItem `json:"media"`
}

type MediaItem struct {
	ID       uint64 `json:"id"`
	FileURL  string `json:"file_url"`
	ThumbURL string `json:"thumb_url"`
	Category string `json:"category"`
}

func (s *HealthCheckService) SubmitCheck(ctx context.Context, kgID, doctorID, checkID uint64, req SubmitHealthCheckReq) (*HealthCheckSubmitResult, error) {
	return s.submitCheck(ctx, kgID, doctorID, checkID, req, false)
}

func (s *HealthCheckService) submitCheck(ctx context.Context, kgID, doctorID, checkID uint64, req SubmitHealthCheckReq, pendingOnly bool) (*HealthCheckSubmitResult, error) {
	check, err := s.visibleChecks(ctx).FindByID(ctx, kgID, checkID)
	if err != nil {
		return nil, err
	}
	if check == nil {
		return nil, ErrHealthCheckNotFound
	}
	observed := check.CheckStatus
	if observed == domain.HealthCheckCompleted || (pendingOnly && observed != domain.HealthCheckPending) {
		return nil, ErrHealthCheckAlreadyDone
	}

	// 锁定服务端查到的班级。任教撤销后须在落库前拒绝，不能等到返回照片时才报错。
	if err := selectWriteTarget(ctx, doctorID, kgID, check.ClassID, check.StudentID, domain.ClientRoleTeacher); err != nil {
		return nil, err
	}

	// Handle skip (child not arrived)
	if req.Skip != nil && *req.Skip {
		if err := s.hc.SkipPending(ctx, check); err != nil {
			return nil, err
		}
		current, err := s.visibleChecks(ctx).FindByID(ctx, kgID, checkID)
		if err != nil {
			return nil, err
		}
		if current == nil {
			return nil, ErrHealthCheckNotFound
		}
		if current.CheckStatus != domain.HealthCheckSkipped {
			return nil, ErrHealthCheckAlreadyDone
		}
		detail, err := s.buildDetail(ctx, current)
		if err != nil {
			return nil, err
		}
		return &HealthCheckSubmitResult{HealthCheckDetail: detail}, nil
	}

	// 取值校验：越界直接拒绝，不落库
	if err := validateHealthItems(req); err != nil {
		return nil, err
	}

	policy, err := s.policy.GetHealthPolicy(ctx, kgID)
	if err != nil {
		return nil, err
	}

	// 合并到当前记录（未提交的字段保持原值），再按合并后的值派生标签
	if req.Temperature != nil {
		check.Temperature = req.Temperature
	}
	if req.ThroatStatus != nil {
		check.ThroatStatus = domain.HealthCheckItem(*req.ThroatStatus)
	}
	if req.HandStatus != nil {
		check.HandStatus = domain.HealthCheckItem(*req.HandStatus)
	}
	if req.MouthStatus != nil {
		check.MouthStatus = domain.HealthCheckItem(*req.MouthStatus)
	}
	if req.EyeStatus != nil {
		check.EyeStatus = domain.HealthCheckItem(*req.EyeStatus)
	}
	if req.SkinStatus != nil {
		check.SkinStatus = domain.HealthCheckItem(*req.SkinStatus)
	}
	check.OverallStatus = domain.HealthCheckOverall(req.OverallStatus)
	if req.IsIsolated != nil {
		check.IsIsolated = *req.IsIsolated
	}
	if policy.TemperatureRequired && check.Temperature == nil {
		return nil, ErrHealthCheckTemperatureRequired
	}
	check.Remark = req.Remark
	check.SymptomTags = deriveSymptomTags(check, policy.FeverThreshold)
	check.OperatorID = &doctorID
	check.CheckStatus = domain.HealthCheckCompleted

	// 条件更新：已完成的记录不接受第二次写入。
	// 先读后写存在并发窗口，让数据库做最终裁决。
	res := s.db.WithContext(ctx).Model(&domain.MorningHealthCheck{}).
		Where("id=? AND kindergarten_id=? AND class_id=? AND student_id=? AND check_status=?", checkID, kgID, check.ClassID, check.StudentID, observed).
		Updates(map[string]any{
			"temperature":    check.Temperature,
			"throat_status":  check.ThroatStatus,
			"hand_status":    check.HandStatus,
			"mouth_status":   check.MouthStatus,
			"eye_status":     check.EyeStatus,
			"skin_status":    check.SkinStatus,
			"overall_status": check.OverallStatus,
			"is_isolated":    check.IsIsolated,
			"symptom_tags":   check.SymptomTags,
			"remark":         check.Remark,
			"operator_id":    check.OperatorID,
			"check_status":   domain.HealthCheckCompleted,
		})
	if res.Error != nil {
		return nil, res.Error
	}
	if res.RowsAffected == 0 {
		// 区分「记录不存在」与「已完成」，避免把并发竞争报成成功
		current, findErr := s.visibleChecks(ctx).FindByID(ctx, kgID, checkID)
		if findErr != nil {
			return nil, findErr
		}
		if current == nil {
			return nil, ErrHealthCheckNotFound
		}
		return nil, ErrHealthCheckAlreadyDone
	}

	updated, err := s.visibleChecks(ctx).FindByID(ctx, kgID, checkID)
	if err != nil {
		return nil, err
	}
	if updated == nil {
		return nil, ErrHealthCheckNotFound
	}
	detail, err := s.buildDetail(ctx, updated)
	if err != nil {
		return nil, err
	}

	// 通知失败不影响晨检结论，但必须在响应中可见
	sent, failed := s.notifyAbnormalParents(ctx, updated, detail)
	return &HealthCheckSubmitResult{
		HealthCheckDetail: detail,
		NotifiedCount:     sent,
		NotifyFailedCount: failed,
	}, nil
}

// ==================== Batch submit ====================

type SubmitHealthCheckBatchReq struct {
	Date           string                       `json:"date"`
	ClassID        *uint64                      `json:"class_id,omitempty"`
	IdempotencyKey string                       `json:"idempotency_key"`
	Items          []SubmitHealthCheckBatchItem `json:"items"`
}

type SubmitHealthCheckBatchItem struct {
	PickupRecordID uint64 `json:"pickup_record_id"`
	SubmitHealthCheckReq
}

type HealthCheckBatchItemResult struct {
	PickupRecordID    uint64 `json:"pickup_record_id"`
	CheckID           uint64 `json:"check_id"`
	Success           bool   `json:"success"`
	AlreadyCompleted  bool   `json:"already_completed,omitempty"`
	OverallStatus     int8   `json:"overall_status"`
	NotifiedCount     int    `json:"notified_count"`
	NotifyFailedCount int    `json:"notify_failed_count"`
	ErrorCode         string `json:"error_code,omitempty"`
	Message           string `json:"message,omitempty"`
}

type HealthCheckBatchResult struct {
	IdempotencyKey        string                       `json:"idempotency_key"`
	Deduplicated          bool                         `json:"deduplicated"`
	Results               []HealthCheckBatchItemResult `json:"results"`
	SuccessCount          int                          `json:"success_count"`
	FailureCount          int                          `json:"failure_count"`
	FailedPickupRecordIDs []uint64                     `json:"failed_pickup_record_ids"`
}

func (s *HealthCheckService) SubmitBatch(ctx context.Context, kgID, doctorID uint64, req SubmitHealthCheckBatchReq) (*HealthCheckBatchResult, error) {
	req.IdempotencyKey = strings.TrimSpace(req.IdempotencyKey)
	if err := validateHealthBatchReq(req); err != nil {
		return nil, err
	}
	requestHash, err := healthBatchRequestHash(req)
	if err != nil {
		return nil, err
	}
	if existing, err := s.hc.FindBatchByKey(ctx, kgID, doctorID, req.IdempotencyKey); err != nil {
		return nil, err
	} else if existing != nil {
		if existing.RequestHash != requestHash {
			return nil, ErrHealthCheckBatchKeyConflict
		}
		return s.replayHealthBatch(ctx, existing, req.Date)
	}

	queueRows, err := s.visibleChecks(ctx).ListQueue(ctx, kgID, req.ClassID, req.Date)
	if err != nil {
		return nil, err
	}
	queueByPickup := indexHealthQueue(queueRows)

	result := &HealthCheckBatchResult{
		IdempotencyKey:        req.IdempotencyKey,
		Results:               make([]HealthCheckBatchItemResult, 0, len(req.Items)),
		FailedPickupRecordIDs: make([]uint64, 0),
	}
	for _, item := range req.Items {
		row, ok := queueByPickup[item.PickupRecordID]
		if !ok {
			result.Results = append(result.Results, missingHealthBatchItem(item))
			continue
		}
		result.Results = append(result.Results, s.submitBatchItem(ctx, kgID, doctorID, req.Date, row, item))
	}
	batch := &domain.HealthCheckBatch{
		KindergartenID: kgID,
		OperatorID:     doctorID,
		Date:           req.Date,
		ClassID:        req.ClassID,
		IdempotencyKey: req.IdempotencyKey,
		RequestHash:    requestHash,
	}
	if m, dedicated := sessionFrom(ctx); dedicated {
		err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			current, err := m.lockHealthBatchQueue(ctx, tx, batch, req.Date, result.Results)
			if err != nil {
				return err
			}
			// 已完成、已跳过等分支没有写入回调，先处理的孩子也可能已调班。
			// 只用仍匹配的记录生成计数和快照，范围外不保留编号、结论或通知详情。
			for i, item := range result.Results {
				before := queueByPickup[item.PickupRecordID]
				now, ok := current[item.PickupRecordID]
				if !ok || now.ClassID != before.ClassID || now.StudentID != before.StudentID || (item.CheckID != 0 && item.CheckID != now.ID) {
					result.Results[i] = missingHealthBatchItem(req.Items[i])
				}
			}
			return saveHealthBatch(ctx, repository.NewHealthCheckRepo(tx), batch, result)
		})
	} else {
		err = saveHealthBatch(ctx, s.hc, batch, result)
	}
	if err != nil {
		if denial := DedicatedWriteDenial(ctx); denial != nil {
			return nil, denial
		}
		// 同键并发请求可能都已逐人处理完；唯一键胜者保存的就是可重放结果。
		existing, findErr := s.hc.FindBatchByKey(ctx, kgID, doctorID, req.IdempotencyKey)
		if findErr != nil {
			return nil, findErr
		}
		if existing == nil {
			return nil, err
		}
		if existing.RequestHash != requestHash {
			return nil, ErrHealthCheckBatchKeyConflict
		}
		return s.replayHealthBatch(ctx, existing, req.Date)
	}
	return result, nil
}

func saveHealthBatch(ctx context.Context, repo *repository.HealthCheckRepo, batch *domain.HealthCheckBatch, result *HealthCheckBatchResult) error {
	for _, item := range result.Results {
		if item.Success {
			result.SuccessCount++
		} else {
			result.FailureCount++
			result.FailedPickupRecordIDs = append(result.FailedPickupRecordIDs, item.PickupRecordID)
		}
	}
	payload, err := json.Marshal(result)
	if err != nil {
		return fmt.Errorf("encode health batch result: %w", err)
	}
	batch.ResponseJSON = string(payload)
	return repo.CreateBatch(ctx, batch)
}

func indexHealthQueue(rows []repository.HealthCheckQueueRow) map[uint64]repository.HealthCheckQueueRow {
	byPickup := make(map[uint64]repository.HealthCheckQueueRow, len(rows))
	for _, row := range rows {
		byPickup[row.PickupRecordID] = row
	}
	return byPickup
}

// 先锁园所，再按当前任教、在读、送入和晨检关联集中复核，直到保存或重放结束。
// 逐项提交及通知不占用这段事务。
func (m miniSession) lockHealthBatchQueue(ctx context.Context, tx *gorm.DB, batch *domain.HealthCheckBatch, date string, items []HealthCheckBatchItemResult) (map[uint64]repository.HealthCheckQueueRow, error) {
	if err := m.lockGrant(tx, batch.OperatorID, batch.KindergartenID, domain.ClientRoleTeacher); err != nil {
		if m.write != nil {
			m.write.reject(tx, err)
		}
		return nil, err
	}
	ids := make([]uint64, len(items))
	for i, item := range items {
		ids[i] = item.PickupRecordID
	}
	repo := repository.NewHealthCheckRepo(tx).ForTeacher(m.uid)
	rows, err := repo.LockBatchQueue(ctx, batch.KindergartenID, batch.ClassID, date, ids)
	if err != nil {
		return nil, err
	}
	return indexHealthQueue(rows), nil
}

func missingHealthBatchItem(item SubmitHealthCheckBatchItem) HealthCheckBatchItemResult {
	return failedHealthBatchItem(item.PickupRecordID, 0, item.OverallStatus, ErrHealthCheckQueueItemNotFound, "该送入记录不在当前班级/日期队列中")
}

func (s *HealthCheckService) submitBatchItem(ctx context.Context, kgID, doctorID uint64, date string, row repository.HealthCheckQueueRow, item SubmitHealthCheckBatchItem) HealthCheckBatchItemResult {
	// 单次批量可跨任教班级，每项保有独立的写入复核范围。
	if m, ok := sessionFrom(ctx); ok && m.write != nil {
		m.write = &writeScope{}
		ctx = m.context(ctx)
		if err := selectWriteTarget(ctx, doctorID, kgID, row.ClassID, row.StudentID, domain.ClientRoleTeacher); err != nil {
			return missingHealthBatchItem(item)
		}
	}
	current := s.applyBatchItem(ctx, kgID, doctorID, date, row, item)
	if errors.Is(DedicatedWriteDenial(ctx), ErrTokenRevoked) {
		// The pre-read row is no longer visible. Do not save its check ID in the replay payload.
		return missingHealthBatchItem(item)
	}
	return current
}

func (s *HealthCheckService) applyBatchItem(ctx context.Context, kgID, doctorID uint64, date string, row repository.HealthCheckQueueRow, item SubmitHealthCheckBatchItem) HealthCheckBatchItemResult {
	result := HealthCheckBatchItemResult{
		PickupRecordID: item.PickupRecordID,
		CheckID:        row.ID,
		OverallStatus:  item.OverallStatus,
	}
	if item.Skip != nil && *item.Skip {
		return failedHealthBatchItem(item.PickupRecordID, row.ID, item.OverallStatus, ErrHealthCheckBatchInvalid, "批量提交不支持跳过，请使用单条晨检接口")
	}

	existing, err := s.hc.FindByPickupRecordIDUnscoped(ctx, item.PickupRecordID)
	if err != nil {
		return failedHealthBatchItem(item.PickupRecordID, row.ID, item.OverallStatus, err, "读取晨检状态失败")
	}
	if existing != nil {
		if existing.DeletedAt.Valid || existing.KindergartenID != kgID || existing.StudentID != row.StudentID || existing.ClassID != row.ClassID || !healthCheckDateMatches(existing.Date, date) {
			return failedHealthBatchItem(item.PickupRecordID, existing.ID, item.OverallStatus, ErrHealthCheckDataConflict, "晨检脏数据与送入队列不一致，已拒绝覆盖")
		}
		result.CheckID = existing.ID
		if existing.CheckStatus == domain.HealthCheckCompleted {
			if existing.OverallStatus == domain.HealthCheckOverall(item.OverallStatus) {
				result.Success = true
				result.AlreadyCompleted = true
				result.OverallStatus = int8(existing.OverallStatus)
				return result
			}
			return failedHealthBatchItem(item.PickupRecordID, existing.ID, item.OverallStatus, ErrHealthCheckAlreadyDone, "该学生已完成晨检，未覆盖原结论")
		}
		if existing.CheckStatus == domain.HealthCheckSkipped {
			return failedHealthBatchItem(item.PickupRecordID, existing.ID, item.OverallStatus, ErrHealthCheckAlreadyDone, "该学生已标记未到园，未覆盖原状态")
		}
	}

	checkID := row.ID
	if checkID == 0 {
		// LEFT JOIN 的 null 行在这里前向修复为真实晨检行；绝不反向伪造 pickup。
		created := &domain.MorningHealthCheck{
			KindergartenID: kgID,
			ClassID:        row.ClassID,
			StudentID:      row.StudentID,
			PickupRecordID: row.PickupRecordID,
			Date:           date,
			CheckStatus:    domain.HealthCheckPending,
		}
		if err := s.hc.Create(ctx, created); err != nil {
			// 并发同 pickup_record_id 创建时，由唯一键决出胜者，随后复用该行。
			existing, findErr := s.hc.FindByPickupRecordIDUnscoped(ctx, item.PickupRecordID)
			if findErr != nil {
				return failedHealthBatchItem(item.PickupRecordID, 0, item.OverallStatus, findErr, "创建晨检记录失败")
			}
			if existing == nil || existing.DeletedAt.Valid || existing.KindergartenID != kgID || existing.StudentID != row.StudentID || existing.ClassID != row.ClassID || !healthCheckDateMatches(existing.Date, date) {
				return failedHealthBatchItem(item.PickupRecordID, 0, item.OverallStatus, ErrHealthCheckDataConflict, "晨检记录创建冲突，已拒绝覆盖")
			}
			checkID = existing.ID
		} else {
			checkID = created.ID
		}
	}
	result.CheckID = checkID

	submitted, err := s.submitCheck(ctx, kgID, doctorID, checkID, item.SubmitHealthCheckReq, true)
	if err != nil {
		if errors.Is(err, ErrHealthCheckAlreadyDone) {
			current, findErr := s.visibleChecks(ctx).FindByID(ctx, kgID, checkID)
			if findErr != nil {
				return failedHealthBatchItem(item.PickupRecordID, checkID, item.OverallStatus, findErr, "读取晨检状态失败")
			}
			if current != nil && current.CheckStatus == domain.HealthCheckSkipped {
				return failedHealthBatchItem(item.PickupRecordID, checkID, item.OverallStatus, ErrHealthCheckAlreadyDone, "该学生已标记未到园，未覆盖原状态")
			}
			if current != nil && current.CheckStatus == domain.HealthCheckCompleted && current.OverallStatus == domain.HealthCheckOverall(item.OverallStatus) {
				result.Success = true
				result.AlreadyCompleted = true
				result.OverallStatus = int8(current.OverallStatus)
				return result
			}
			return failedHealthBatchItem(item.PickupRecordID, checkID, item.OverallStatus, ErrHealthCheckAlreadyDone, "该学生已完成晨检，未覆盖原结论")
		}
		return failedHealthBatchItem(item.PickupRecordID, checkID, item.OverallStatus, err, healthCheckSubmitMessage(err))
	}
	result.Success = true
	result.OverallStatus = int8(submitted.OverallStatus)
	result.NotifiedCount = submitted.NotifiedCount
	result.NotifyFailedCount = submitted.NotifyFailedCount
	return result
}

func healthCheckDateMatches(stored, date string) bool {
	return len(stored) >= len(date) && stored[:len(date)] == date
}

func validateHealthBatchReq(req SubmitHealthCheckBatchReq) error {
	if _, err := time.Parse("2006-01-02", req.Date); err != nil {
		return fmt.Errorf("%w: date 必须为 YYYY-MM-DD", ErrHealthCheckBatchInvalid)
	}
	if req.IdempotencyKey == "" || len(req.IdempotencyKey) > 64 {
		return fmt.Errorf("%w: idempotency_key 必须为 1-64 个字符", ErrHealthCheckBatchInvalid)
	}
	if req.ClassID != nil && *req.ClassID == 0 {
		return fmt.Errorf("%w: class_id 无效", ErrHealthCheckBatchInvalid)
	}
	if len(req.Items) == 0 || len(req.Items) > 200 {
		return fmt.Errorf("%w: items 必须为 1-200 条", ErrHealthCheckBatchInvalid)
	}
	seen := make(map[uint64]struct{}, len(req.Items))
	for _, item := range req.Items {
		if item.PickupRecordID == 0 {
			return fmt.Errorf("%w: pickup_record_id 无效", ErrHealthCheckBatchInvalid)
		}
		if _, ok := seen[item.PickupRecordID]; ok {
			return fmt.Errorf("%w: pickup_record_id 重复", ErrHealthCheckBatchInvalid)
		}
		seen[item.PickupRecordID] = struct{}{}
	}
	return nil
}

func healthBatchRequestHash(req SubmitHealthCheckBatchReq) (string, error) {
	payload, err := json.Marshal(req)
	if err != nil {
		return "", fmt.Errorf("encode health batch request hash: %w", err)
	}
	sum := sha256.Sum256(payload)
	return hex.EncodeToString(sum[:]), nil
}

func (s *HealthCheckService) replayHealthBatch(ctx context.Context, batch *domain.HealthCheckBatch, date string) (*HealthCheckBatchResult, error) {
	var result HealthCheckBatchResult
	if err := json.Unmarshal([]byte(batch.ResponseJSON), &result); err != nil {
		return nil, fmt.Errorf("decode health batch result: %w", err)
	}
	// 命中相同请求只复用处理结果，任教关系仍按当前队列检查。
	if m, dedicated := sessionFrom(ctx); dedicated {
		err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			current, err := m.lockHealthBatchQueue(ctx, tx, batch, date, result.Results)
			if err != nil {
				return err
			}
			for _, item := range result.Results {
				if item.CheckID != 0 && current[item.PickupRecordID].ID != item.CheckID {
					return ErrHealthCheckQueueItemNotFound
				}
			}
			// 新批次由 CreateBatch 的写入守卫复核。重放不写库，需在等锁后
			// 重新核实园锁不能保护的本端凭据和发行证明。
			if err := m.lockApp(tx); err != nil {
				if m.write != nil {
					m.write.reject(tx, err)
				}
				return err
			}
			return nil
		})
		if err != nil {
			return nil, err
		}
	}
	result.Deduplicated = true
	return &result, nil
}

func failedHealthBatchItem(pickupRecordID, checkID uint64, overall int8, err error, message string) HealthCheckBatchItemResult {
	code := "HEALTH_CHECK_SUBMIT_FAILED"
	switch {
	case errors.Is(err, ErrHealthCheckQueueItemNotFound):
		code = "HEALTH_CHECK_QUEUE_ITEM_NOT_FOUND"
	case errors.Is(err, ErrHealthCheckDataConflict):
		code = "HEALTH_CHECK_DATA_CONFLICT"
	case errors.Is(err, ErrHealthCheckAlreadyDone):
		code = "HEALTH_CHECK_ALREADY_COMPLETED"
	case errors.Is(err, ErrHealthCheckInvalidItem):
		code = "HEALTH_CHECK_INVALID_ITEM"
	case errors.Is(err, ErrHealthCheckTemperatureRequired):
		code = "HEALTH_CHECK_TEMPERATURE_REQUIRED"
	case errors.Is(err, ErrHealthCheckBatchInvalid):
		code = "HEALTH_CHECK_BATCH_INVALID"
	}
	return HealthCheckBatchItemResult{
		PickupRecordID: pickupRecordID,
		CheckID:        checkID,
		Success:        false,
		OverallStatus:  overall,
		ErrorCode:      code,
		Message:        message,
	}
}

func healthCheckSubmitMessage(err error) string {
	switch {
	case errors.Is(err, ErrHealthCheckInvalidItem), errors.Is(err, ErrHealthCheckTemperatureRequired):
		return err.Error()
	default:
		return "提交失败，请重试"
	}
}

func validateHealthItems(req SubmitHealthCheckReq) error {
	items := []struct {
		name  string
		value *int8
		max   int8
	}{
		{"throat_status", req.ThroatStatus, 2},
		{"hand_status", req.HandStatus, 3},
		{"mouth_status", req.MouthStatus, 3},
		{"eye_status", req.EyeStatus, 2},
		{"skin_status", req.SkinStatus, 3},
	}
	for _, item := range items {
		if item.value == nil {
			continue
		}
		if *item.value < 0 || *item.value > item.max {
			return fmt.Errorf("%w: %s 取值必须在 0-%d 之间", ErrHealthCheckInvalidItem, item.name, item.max)
		}
	}
	if req.OverallStatus < 0 || req.OverallStatus > 2 {
		return fmt.Errorf("%w: overall_status 取值必须在 0-2 之间", ErrHealthCheckInvalidItem)
	}
	return nil
}

// deriveSymptomTags 由体温与五项检查值派生症状标签。
// 3=其他 没有对应的权威标签，不臆造；家长视图通过 readableAbnormalItems 仍能看到。
func deriveSymptomTags(check *domain.MorningHealthCheck, feverThreshold float64) string {
	tags := make([]string, 0, 8)
	if check.Temperature != nil && *check.Temperature >= feverThreshold {
		tags = append(tags, "fever")
	}
	switch check.ThroatStatus {
	case 1:
		tags = append(tags, "red_throat")
	case 2:
		tags = append(tags, "swollen_throat")
	}
	switch check.HandStatus {
	case 1:
		tags = append(tags, "hand_rash")
	case 2:
		tags = append(tags, "hand_blister")
	}
	switch check.MouthStatus {
	case 1:
		tags = append(tags, "mouth_ulcer")
	case 2:
		tags = append(tags, "mouth_blister")
	}
	switch check.EyeStatus {
	case 1:
		tags = append(tags, "red_eye")
	case 2:
		tags = append(tags, "eye_discharge")
	}
	switch check.SkinStatus {
	case 1:
		tags = append(tags, "skin_rash")
	case 2:
		tags = append(tags, "skin_blister")
	}
	return strings.Join(tags, ",")
}

func (s *HealthCheckService) notifyAbnormalParents(ctx context.Context, check *domain.MorningHealthCheck, detail *HealthCheckDetail) (sent, failed int) {
	if check.OverallStatus == domain.HealthOverallHealthy {
		return 0, 0
	}
	parents := parentUserIDs(ctx, s.db, check.StudentID)
	if len(parents) == 0 {
		return 0, 0
	}

	conclusion := overallStatusLabel(check.OverallStatus)
	title := fmt.Sprintf("晨检提醒：%s %s", detail.StudentName, conclusion)
	if check.OverallStatus == domain.HealthOverallReject && check.IsIsolated {
		title = "【紧急】" + title
	}
	content := fmt.Sprintf("今日（%s）晨检结论为「%s」。", normalizeDate(check.Date), conclusion)
	if items := readableAbnormalItems(check); len(items) > 0 {
		labels := make([]string, 0, len(items))
		for _, item := range items {
			labels = append(labels, item.PartLabel+item.StatusLabel)
		}
		content += "异常项：" + strings.Join(labels, "、") + "。"
	}
	if check.Remark != "" {
		content += "保健医备注：" + check.Remark + "。"
	}
	content += "请在「我的 → 幼儿档案」查看详情。"

	recipients := make([]messageRecipient, 0, len(parents))
	for _, parentID := range parents {
		recipients = append(recipients, messageRecipient{
			UserID:         parentID,
			Context:        domain.MessageContextChild,
			KindergartenID: check.KindergartenID,
			StudentID:      check.StudentID,
			ContextSource:  domain.MessageContextSourceHealthCheck,
		})
	}
	return sendMessageToRecipients(ctx, s.msgRepo, recipients, domain.MessageTypeSystem, title, content, check.ID, true)
}

func (s *HealthCheckService) GetDetail(ctx context.Context, kgID, checkID uint64) (*HealthCheckDetail, error) {
	check, err := s.visibleChecks(ctx).FindByID(ctx, kgID, checkID)
	if err != nil {
		return nil, err
	}
	if check == nil {
		return nil, ErrHealthCheckNotFound
	}
	return s.buildDetail(ctx, check)
}

func (s *HealthCheckService) buildDetail(ctx context.Context, check *domain.MorningHealthCheck) (*HealthCheckDetail, error) {
	// 详情、完成和跳过都按本次晨检记录的班级复核附件。
	mediaFrom(ctx).classID = check.ClassID
	type nameRow struct {
		StudentName string `gorm:"column:student_name"`
		ClassName   string `gorm:"column:class_name"`
	}
	var nr nameRow
	s.db.WithContext(ctx).Raw(`
		SELECT s.name AS student_name, c.name AS class_name
		FROM students s INNER JOIN classes c ON c.id = s.class_id
		WHERE s.id = ? AND s.kindergarten_id = ? AND s.deleted_at IS NULL`,
		check.StudentID, check.KindergartenID).Scan(&nr)

	media, _ := s.hc.ListMediaByCheckID(ctx, check.ID)
	mitems := make([]MediaItem, 0, len(media))
	for _, m := range media {
		mitems = append(mitems, MediaItem{ID: m.ID, FileURL: m.FileURL, ThumbURL: m.ThumbURL, Category: m.Category})
	}

	return &HealthCheckDetail{
		ID: check.ID, PickupRecordID: check.PickupRecordID,
		StudentID: check.StudentID, StudentName: nr.StudentName, ClassName: nr.ClassName,
		CheckStatus:  int8(check.CheckStatus),
		Temperature:  check.Temperature,
		ThroatStatus: int8(check.ThroatStatus), HandStatus: int8(check.HandStatus),
		MouthStatus: int8(check.MouthStatus), EyeStatus: int8(check.EyeStatus),
		SkinStatus: int8(check.SkinStatus), OverallStatus: int8(check.OverallStatus),
		IsIsolated: check.IsIsolated, SymptomTags: check.SymptomTags, Remark: check.Remark,
		Media: mitems,
	}, nil
}

// ==================== Media ====================

var healthMediaCategories = map[string]struct{}{
	"throat": {}, "hand": {}, "mouth": {}, "eye": {}, "skin": {},
}

// AddMedia 把已上传的文件关联到晨检记录。
//
// 文件经 POST /common/upload 上传（biz_type=health），这里只接收 file_id；
// URL/缩略图/大小从 files 行读取，避免客户端伪造。
// 租户边界：晨检记录必须属于当前园所；文件必须是当前操作者上传的晨检文件。
func (s *HealthCheckService) AddMedia(ctx context.Context, kgID, checkID, fileID, operatorID uint64, category, refDesc string) (*MediaItem, error) {
	if _, ok := healthMediaCategories[category]; !ok {
		return nil, fmt.Errorf("%w: 未知拍摄部位 %q", ErrHealthCheckMediaInvalid, category)
	}
	check, err := s.visibleChecks(ctx).FindByID(ctx, kgID, checkID)
	if err != nil {
		return nil, err
	}
	if check == nil {
		return nil, ErrHealthCheckNotFound
	}

	if err := selectWriteTarget(ctx, operatorID, kgID, check.ClassID, check.StudentID, domain.ClientRoleTeacher); err != nil {
		return nil, err
	}
	file, err := s.fileRepo.FindByID(ctx, fileID)
	if err != nil {
		return nil, err
	}
	if file == nil {
		return nil, fmt.Errorf("%w: 文件不存在", ErrHealthCheckMediaInvalid)
	}
	if !mediaFileAllowed(ctx, *file, kgID, operatorID, "health", false) {
		return nil, ErrHealthCheckMediaInvalid
	}
	if file.BizType != "health" {
		return nil, fmt.Errorf("%w: 文件不属于晨检业务", ErrHealthCheckMediaInvalid)
	}
	if file.UserID != operatorID {
		return nil, fmt.Errorf("%w: 只能关联本人上传的文件", ErrHealthCheckMediaInvalid)
	}

	m := &domain.HealthCheckMedia{
		CheckID: checkID, FileID: &fileID,
		FileURL: file.FileURL, ThumbURL: file.ThumbURL,
		Category: category, RefDesc: refDesc,
		FileName: file.FileName, FileSize: file.FileSize,
	}
	if _, ok := sessionFrom(ctx); ok || mediaFrom(ctx).admin {
		err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			if scope := mediaFrom(ctx); scope.admin {
				if err := (&mediaRead{mediaScope: scope, tx: tx}).lock(ctx); err != nil {
					return err
				}
			} else {
				tc := &TeacherPortalContext{UserID: operatorID, KindergartenID: kgID, ClassID: check.ClassID}
				if err := lockTeacherMedia(ctx, tx, tc); err != nil {
					return err
				}
			}
			var n int64
			if err := tx.Model(&domain.MorningHealthCheck{}).Joins("JOIN students st ON st.id=morning_health_checks.student_id AND st.class_id=morning_health_checks.class_id AND st.kindergarten_id=morning_health_checks.kindergarten_id AND st.deleted_at IS NULL AND st.status=1").Where("morning_health_checks.id=? AND morning_health_checks.class_id=? AND morning_health_checks.kindergarten_id=?", checkID, check.ClassID, kgID).Count(&n).Error; err != nil || n != 1 {
				return ErrHealthCheckNotFound
			}
			var fresh domain.File
			if err := tx.First(&fresh, fileID).Error; err != nil || fresh.FileType != "image" || fresh.FileURL != file.FileURL || !mediaFileAllowed(ctx, fresh, kgID, operatorID, "health", false) {
				return ErrHealthCheckMediaInvalid
			}
			return repository.NewHealthCheckRepo(tx).CreateMedia(ctx, m)
		})
	} else {
		err = s.hc.CreateMedia(ctx, m)
	}
	if err != nil {
		return nil, err
	}
	mediaFrom(ctx).classID = check.ClassID
	return &MediaItem{ID: m.ID, FileURL: m.FileURL, ThumbURL: m.ThumbURL, Category: m.Category}, nil
}

// ==================== Stats ====================

type HealthStatsResp struct {
	Date          string                `json:"date"`
	ByClass       []HealthCheckStatsRow `json:"by_class"`
	Symptoms      []SymptomCount        `json:"symptoms"`
	TotalStudents int64                 `json:"total_students"`
}

type HealthCheckStatsRow struct {
	ClassID   uint64 `json:"class_id"`
	ClassName string `json:"class_name"`
	Total     int64  `json:"total"`
	Pending   int64  `json:"pending"`
	Completed int64  `json:"completed"`
	Healthy   int64  `json:"healthy"`
	Observe   int64  `json:"observe"`
	Reject    int64  `json:"reject"`
}

type SymptomCount struct {
	Tag   string `json:"tag"`
	Count int64  `json:"count"`
}

func (s *HealthCheckService) GetStats(ctx context.Context, kgID uint64, date string) (*HealthStatsResp, error) {
	byClass, err := s.visibleChecks(ctx).StatsByDate(ctx, kgID, date)
	if err != nil {
		return nil, err
	}
	symptoms, err := s.visibleChecks(ctx).SymptomRanking(ctx, kgID, date)
	if err != nil {
		return nil, err
	}

	rows := make([]HealthCheckStatsRow, 0, len(byClass))
	var total int64
	for _, r := range byClass {
		rows = append(rows, HealthCheckStatsRow{
			ClassID: r.ClassID, ClassName: r.ClassName,
			Total: r.Total, Pending: r.Pending, Completed: r.Completed,
			Healthy: r.Healthy, Observe: r.Observe, Reject: r.Reject,
		})
		total += r.Total
	}

	sc := make([]SymptomCount, 0, len(symptoms))
	for _, s := range symptoms {
		sc = append(sc, SymptomCount{Tag: s.Tag, Count: s.Count})
	}

	return &HealthStatsResp{Date: date, ByClass: rows, Symptoms: sc, TotalStudents: total}, nil
}
