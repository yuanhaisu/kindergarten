package service

// 家长端「今日接送状态」聚合（GET /parent/pickup/today）回归。
// 状态只由当日最后一条记录的方向决定；in_park_minutes 仅在既有送入又有接走时计算。
// 记录直接落库以固定时间点，避免依赖时钟。

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
)

// todayFixture 在接送夹具上补一个带班级的上下文，并返回当日零点。
func newTodayFixture(t *testing.T, deadline string) (*parentPickupFixture, time.Time) {
	t.Helper()
	f := newParentPickupFixture(t, deadline, testPickupClass)
	now := time.Now()
	day := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.Local)
	// 真实链路由 ResolveContext 预加载 Class；这里手动补上以覆盖 deadline 取值。
	f.pc.Class = &domain.Class{PickupDeadline: deadline}
	return f, day
}

// at 返回当日 hh:mm 的本地时刻。
func todayAt(day time.Time, hour, minute int) time.Time {
	return time.Date(day.Year(), day.Month(), day.Day(), hour, minute, 0, 0, time.Local)
}

func (f *parentPickupFixture) addRecord(t *testing.T, day time.Time, typ domain.PickupType, at time.Time) uint64 {
	t.Helper()
	rec := &domain.PickupRecord{
		KindergartenID: testPickupKG,
		ClassID:        testPickupClass,
		StudentID:      f.studentID,
		Date:           day,
		Type:           typ,
		Method:         domain.PickupMethodManual,
		PickupName:     "测试接送人",
		OperatorID:     testPickupOperatorID,
		RecordedAt:     at,
	}
	require.NoError(t, f.pf.svc.db.Create(rec).Error)
	return rec.ID
}

// TC-NEW-PKU-140 当日无记录 → not_arrived，时间字段为空，放学时刻取班级配置。
func TestParentPickupToday_NotArrived(t *testing.T) {
	f, day := newTodayFixture(t, "17:30")

	resp, err := f.svc.TodayPickupStatus(ctx(), f.pc)
	require.NoError(t, err)
	assert.Equal(t, "not_arrived", resp["state"])
	assert.Equal(t, "未入园", resp["state_label"])
	assert.Equal(t, day.Format("2006-01-02"), resp["date"])
	assert.Equal(t, f.studentID, resp["student_id"])
	assert.Equal(t, "17:30", resp["pickup_deadline"])
	assert.Nil(t, resp["first_drop_at"])
	assert.Nil(t, resp["last_pickup_at"])
	assert.Nil(t, resp["in_park_minutes"])
	assert.Empty(t, resp["timeline"].([]map[string]any))
}

// TC-NEW-PKU-141 仅送入 → in_park；在园时长为空。
func TestParentPickupToday_InPark(t *testing.T) {
	f, day := newTodayFixture(t, "17:30")
	dropID := f.addRecord(t, day, domain.PickupTypeDropOff, todayAt(day, 8, 0))

	resp, err := f.svc.TodayPickupStatus(ctx(), f.pc)
	require.NoError(t, err)
	assert.Equal(t, "in_park", resp["state"])
	assert.Equal(t, "在园中", resp["state_label"])
	assert.Nil(t, resp["last_pickup_at"])
	assert.Nil(t, resp["in_park_minutes"], "未接走不得计算在园时长")

	first, _ := resp["first_drop_at"].(string)
	require.NotEmpty(t, first)
	parsed, err := time.Parse(time.RFC3339, first)
	require.NoError(t, err)
	assert.True(t, parsed.Equal(todayAt(day, 8, 0)), "first_drop_at 应为首次送入时刻")

	timeline := resp["timeline"].([]map[string]any)
	require.Len(t, timeline, 1)
	assert.Equal(t, dropID, timeline[0]["id"])
	assert.Equal(t, int8(domain.PickupTypeDropOff), timeline[0]["type"])
	assert.Equal(t, "送入", timeline[0]["type_label"])
	assert.Equal(t, "手动", timeline[0]["method_label"])
}

// TC-NEW-PKU-142 送入 + 接走 → picked_up；在园时长 = 首次送入 → 最后接走。
func TestParentPickupToday_PickedUpMinutes(t *testing.T) {
	f, day := newTodayFixture(t, "17:30")
	f.addRecord(t, day, domain.PickupTypeDropOff, todayAt(day, 8, 0))
	f.addRecord(t, day, domain.PickupTypePickUp, todayAt(day, 16, 30))

	resp, err := f.svc.TodayPickupStatus(ctx(), f.pc)
	require.NoError(t, err)
	assert.Equal(t, "picked_up", resp["state"])
	assert.Equal(t, "已接走", resp["state_label"])
	assert.Equal(t, 510, resp["in_park_minutes"], "08:00 → 16:30 应为 510 分钟")

	timeline := resp["timeline"].([]map[string]any)
	require.Len(t, timeline, 2)
	assert.Equal(t, int8(domain.PickupTypeDropOff), timeline[0]["type"], "时间线必须按 recorded_at 升序")
	assert.Equal(t, int8(domain.PickupTypePickUp), timeline[1]["type"])
}

// TC-NEW-PKU-143 多次进出：在园时长锚定首次送入与最后一次接走。
func TestParentPickupToday_MultipleCycles(t *testing.T) {
	f, day := newTodayFixture(t, "17:30")
	f.addRecord(t, day, domain.PickupTypeDropOff, todayAt(day, 8, 0))
	f.addRecord(t, day, domain.PickupTypePickUp, todayAt(day, 12, 0))
	f.addRecord(t, day, domain.PickupTypeDropOff, todayAt(day, 13, 0))
	f.addRecord(t, day, domain.PickupTypePickUp, todayAt(day, 16, 30))

	resp, err := f.svc.TodayPickupStatus(ctx(), f.pc)
	require.NoError(t, err)
	assert.Equal(t, "picked_up", resp["state"])
	assert.Equal(t, 510, resp["in_park_minutes"])
	assert.Len(t, resp["timeline"].([]map[string]any), 4)
}

// TC-NEW-PKU-144 脏数据：只有接走没有送入 → 仍为 picked_up，但无在园时长。
func TestParentPickupToday_PickupOnlyDirtyData(t *testing.T) {
	f, day := newTodayFixture(t, "17:30")
	f.addRecord(t, day, domain.PickupTypePickUp, todayAt(day, 16, 30))

	resp, err := f.svc.TodayPickupStatus(ctx(), f.pc)
	require.NoError(t, err)
	assert.Equal(t, "picked_up", resp["state"])
	assert.Nil(t, resp["first_drop_at"])
	assert.Nil(t, resp["in_park_minutes"], "无送入记录时不得臆造在园时长")
}

// TC-NEW-PKU-145 班级放学时刻为空或非法 → 回退 16:00。
func TestParentPickupToday_DeadlineFallback(t *testing.T) {
	for _, deadline := range []string{"", "not-a-time", "25:00"} {
		// 库里的 class.pickup_deadline 是窄字符串列，非法值无法落库；
		// 这里只覆盖服务层解析兜底，故落库用合法值、内存里替换为待测值。
		f := newParentPickupFixture(t, "16:00", testPickupClass)
		f.pc.Class = &domain.Class{PickupDeadline: deadline}
		resp, err := f.svc.TodayPickupStatus(ctx(), f.pc)
		require.NoError(t, err)
		assert.Equal(t, "16:00", resp["pickup_deadline"], "deadline=%q 必须回退 16:00", deadline)
	}
}
