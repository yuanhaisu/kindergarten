package service

// B07 接送多孩隔离 + 关系枚举 9 值回归。
//
// 修复前 ListPickupRecords / ListAuthorizedPersons 用 pc.Students（家庭全部孩子）
// 取数：家长切到孩子 A，仍会看到孩子 B 的接送记录与授权接送人。同理关系枚举
// 只有 5 个英文 code，且创建/编辑接口对 relation 只校验非空，任意字符串都会落库。
// 这里用「两班级两孩子」夹具把两条不变式钉死。

import (
	"context"
	"encoding/json"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/testutil/testdb"
)

// 9904xx 段：避开 9900（接送）、9902（首页 feed）、9903（日历/评论）、9911（晨检）等既有夹具。
const (
	testB07KG       uint64 = 990401
	testB07ClassA   uint64 = 990402
	testB07ClassB   uint64 = 990403
	testB07StudentA uint64 = 990404
	testB07StudentB uint64 = 990405
	testB07Parent   uint64 = 990406
	testB07Teacher  uint64 = 990407
	testB07RecordA  uint64 = 990408
	testB07RecordB  uint64 = 990409
	testB07AuthA    uint64 = 990410
	testB07AuthB    uint64 = 990411
)

func openB07TestDB(t *testing.T) *gorm.DB {
	t.Helper()
	if strings.TrimSpace(os.Getenv(testdb.TestDSNEnv)) == "" {
		t.Fatalf("必须显式设置 %s 指向独立测试库；B07 接送测试禁止回退开发库", testdb.TestDSNEnv)
	}
	db := testdb.Open(t)
	return db
}

// cleanB07Fixture 按 ID 硬删（Unscoped）。先查出行 ID 打日志，作为清理证据；
// 软删行会占住唯一索引，必须 Unscoped，否则重跑会撞键。
func cleanB07Fixture(t *testing.T, db *gorm.DB) {
	t.Helper()
	studentIDs := []uint64{testB07StudentA, testB07StudentB}

	var authIDs []uint64
	require.NoError(t, db.Unscoped().Model(&domain.PickupAuthorization{}).
		Where("student_id IN ?", studentIDs).Pluck("id", &authIDs).Error)
	var recordIDs []uint64
	require.NoError(t, db.Unscoped().Model(&domain.PickupRecord{}).
		Where("student_id IN ?", studentIDs).Pluck("id", &recordIDs).Error)

	del := func(model any, query string, args ...any) {
		if err := db.Unscoped().Where(query, args...).Delete(model).Error; err != nil {
			t.Logf("cleanup: %v", err)
		}
	}
	del(&domain.PickupAuthorization{}, "student_id IN ?", studentIDs)
	del(&domain.PickupRecord{}, "student_id IN ?", studentIDs)
	del(&domain.StudentParent{}, "student_id IN ?", studentIDs)
	del(&domain.UserRole{}, "user_id = ?", testB07Parent)
	del(&domain.Student{}, "id IN ?", studentIDs)
	del(&domain.Class{}, "id IN ?", []uint64{testB07ClassA, testB07ClassB})
	del(&domain.User{}, "id IN ?", []uint64{testB07Parent, testB07Teacher})
	del(&domain.Kindergarten{}, "id = ?", testB07KG)

	t.Logf("B07 cleanup: pickup_authorizations ids=%v pickup_records ids=%v（按 ID Unscoped 硬删）",
		authIDs, recordIDs)
}

func setupB07Fixture(t *testing.T) (*gorm.DB, *ParentPortalService) {
	t.Helper()
	db := openB07TestDB(t)
	cleanB07Fixture(t, db)
	t.Cleanup(func() { cleanB07Fixture(t, db) })

	validDate := time.Date(2021, 6, 1, 0, 0, 0, 0, time.Local)
	require.NoError(t, db.Create(&domain.User{
		BaseModel: domain.BaseModel{ID: testB07Parent}, Nickname: "B07回归家长", PasswordHash: "x",
	}).Error)
	require.NoError(t, db.Create(&domain.User{
		BaseModel: domain.BaseModel{ID: testB07Teacher}, Nickname: "B07回归老师", PasswordHash: "x",
	}).Error)
	require.NoError(t, db.Create(&domain.Kindergarten{
		BaseModel: domain.BaseModel{ID: testB07KG}, Name: "测试园所-B07接送",
	}).Error)
	for _, c := range []domain.Class{
		{BaseModel: domain.BaseModel{ID: testB07ClassA}, KindergartenID: testB07KG, Name: "B07A班", Grade: "小班", Status: 1},
		{BaseModel: domain.BaseModel{ID: testB07ClassB}, KindergartenID: testB07KG, Name: "B07B班", Grade: "小班", Status: 1},
	} {
		require.NoError(t, db.Create(&c).Error)
	}

	// MySQL 严格模式拒绝 time.Time 零值，生日/入园日必须给真值。
	for _, st := range []domain.Student{
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testB07StudentA}},
			KindergartenID: testB07KG, ClassID: testB07ClassA, Name: "B07学生A", Status: 1,
			Birthday: validDate, EnrollDate: validDate},
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testB07StudentB}},
			KindergartenID: testB07KG, ClassID: testB07ClassB, Name: "B07学生B", Status: 1,
			Birthday: validDate, EnrollDate: validDate},
	} {
		require.NoError(t, db.Create(&st).Error)
	}
	for _, sp := range []domain.StudentParent{
		{StudentID: testB07StudentA, UserID: testB07Parent, Relation: domain.RelationMother, IsPrimary: true},
		{StudentID: testB07StudentB, UserID: testB07Parent, Relation: domain.RelationFather},
	} {
		require.NoError(t, db.Create(&sp).Error)
	}
	kgID := testB07KG
	require.NoError(t, db.Create(&domain.UserRole{
		UserID: testB07Parent, Role: "parent", KindergartenID: &kgID,
	}).Error)

	day := time.Date(2026, 10, 28, 0, 0, 0, 0, time.Local)
	for _, r := range []domain.PickupRecord{
		{BaseModel: domain.BaseModel{ID: testB07RecordA}, KindergartenID: testB07KG, ClassID: testB07ClassA,
			StudentID: testB07StudentA, Date: day, Type: domain.PickupTypeDropOff, Method: domain.PickupMethodManual,
			PickupName: "妈妈（家长A）", PickupRelation: "mother", OperatorID: testB07Teacher,
			RecordedAt: day.Add(8 * time.Hour)},
		{BaseModel: domain.BaseModel{ID: testB07RecordB}, KindergartenID: testB07KG, ClassID: testB07ClassB,
			StudentID: testB07StudentB, Date: day, Type: domain.PickupTypeDropOff, Method: domain.PickupMethodManual,
			PickupName: "爸爸（家长B）", PickupRelation: "father", OperatorID: testB07Teacher,
			RecordedAt: day.Add(8*time.Hour + time.Minute)},
	} {
		require.NoError(t, db.Create(&r).Error)
	}
	for _, a := range []domain.PickupAuthorization{
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testB07AuthA}},
			StudentID: testB07StudentA, Name: "A的奶奶", Phone: "13800000001", Relation: "grandmother",
			Status: 1, ReviewStatus: 1, AuthType: "permanent", AllowPickup: true, NotifyOnPickup: true},
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testB07AuthB}},
			StudentID: testB07StudentB, Name: "B的外公", Phone: "13800000002", Relation: "grandfather",
			Status: 1, ReviewStatus: 1, AuthType: "permanent", AllowPickup: true, NotifyOnPickup: true},
	} {
		require.NoError(t, db.Create(&a).Error)
	}

	svc := NewParentPortalService(db,
		repository.NewParentRepo(db), repository.NewUserRoleRepo(db),
		repository.NewStudentRepo(db), repository.NewClassRepo(db),
		repository.NewPickupRepo(db), repository.NewCalendarRepo(db),
		repository.NewNoticeRepo(db))
	return db, svc
}

func b07ResolveContext(t *testing.T, svc *ParentPortalService, studentID *uint64) *ParentPortalContext {
	t.Helper()
	pc, err := svc.ResolveContext(context.Background(), testB07Parent, testB07KG, studentID)
	require.NoError(t, err)
	require.NotNil(t, pc.CurrentStudent)
	return pc
}

type b07PickupList struct {
	List []struct {
		ID             uint64 `json:"id"`
		StudentName    string `json:"student_name"`
		PickupRelation string `json:"pickup_relation"`
	} `json:"list"`
	Total int64 `json:"total"`
}

// ListPickupRecords 返回的 list 是函数内局部结构体，测试侧只能经 JSON 解码。
func b07DecodePickupList(t *testing.T, resp map[string]any) b07PickupList {
	t.Helper()
	raw, err := json.Marshal(resp)
	require.NoError(t, err)
	var out b07PickupList
	require.NoError(t, json.Unmarshal(raw, &out))
	return out
}

// TC-B07-001 接送记录按当前孩子隔离，A/B 互不串数据；缺省 student_id 用当前孩子而非全部孩子。
func TestParentPickupRecords_ScopedToCurrentStudent(t *testing.T) {
	_, svc := setupB07Fixture(t)
	studentA, studentB := testB07StudentA, testB07StudentB

	pcA := b07ResolveContext(t, svc, &studentA)
	respA, err := svc.ListPickupRecords(context.Background(), pcA, 1, 20)
	require.NoError(t, err)
	listA := b07DecodePickupList(t, respA)
	require.Len(t, listA.List, 1, "孩子 A 只能看到自己的 1 条记录")
	assert.Equal(t, testB07RecordA, listA.List[0].ID)
	assert.Equal(t, int64(1), listA.Total)

	pcB := b07ResolveContext(t, svc, &studentB)
	respB, err := svc.ListPickupRecords(context.Background(), pcB, 1, 20)
	require.NoError(t, err)
	listB := b07DecodePickupList(t, respB)
	require.Len(t, listB.List, 1, "孩子 B 只能看到自己的 1 条记录")
	assert.Equal(t, testB07RecordB, listB.List[0].ID)
	assert.NotEqual(t, testB07RecordA, listB.List[0].ID, "B 的列表不得混入 A 的记录")

	// 无 student_id：回落到默认孩子（按 student_id 升序的第一个），不得返回全部孩子。
	pcDefault := b07ResolveContext(t, svc, nil)
	assert.Equal(t, testB07StudentA, pcDefault.CurrentStudent.ID)
	respDefault, err := svc.ListPickupRecords(context.Background(), pcDefault, 1, 20)
	require.NoError(t, err)
	listDefault := b07DecodePickupList(t, respDefault)
	require.Len(t, listDefault.List, 1, "未显式指定 student_id 时不得返回全部孩子的记录")
	assert.Equal(t, testB07RecordA, listDefault.List[0].ID)
}

// TC-B07-002 授权接送人按当前孩子隔离；缺省 student_id 用当前孩子。
func TestParentAuthorizedPersons_ScopedToCurrentStudent(t *testing.T) {
	_, svc := setupB07Fixture(t)
	studentA, studentB := testB07StudentA, testB07StudentB

	pcA := b07ResolveContext(t, svc, &studentA)
	respA, err := svc.ListAuthorizedPersons(context.Background(), pcA, false, 1, 20)
	require.NoError(t, err)
	listA, ok := respA["list"].([]map[string]any)
	require.True(t, ok)
	require.Len(t, listA, 1, "孩子 A 只能看到自己的授权人")
	assert.Equal(t, testB07AuthA, listA[0]["id"])
	assert.Equal(t, testB07StudentA, listA[0]["student_id"])

	pcB := b07ResolveContext(t, svc, &studentB)
	respB, err := svc.ListAuthorizedPersons(context.Background(), pcB, false, 1, 20)
	require.NoError(t, err)
	listB, ok := respB["list"].([]map[string]any)
	require.True(t, ok)
	require.Len(t, listB, 1, "孩子 B 只能看到自己的授权人")
	assert.Equal(t, testB07AuthB, listB[0]["id"])
	assert.Equal(t, testB07StudentB, listB[0]["student_id"])

	pcDefault := b07ResolveContext(t, svc, nil)
	respDefault, err := svc.ListAuthorizedPersons(context.Background(), pcDefault, false, 1, 20)
	require.NoError(t, err)
	listDefault, ok := respDefault["list"].([]map[string]any)
	require.True(t, ok)
	require.Len(t, listDefault, 1, "未显式指定 student_id 时不得返回全部孩子的授权人")
	assert.Equal(t, testB07AuthA, listDefault[0]["id"])
}

// TC-B07-003 9 个关系 code 均可创建，落库为稳定代码，服务端标签映射覆盖 9 值。
func TestCreateAuthorizedPerson_AcceptsNineRelationCodes(t *testing.T) {
	db, svc := setupB07Fixture(t)
	studentA := testB07StudentA
	pcA := b07ResolveContext(t, svc, &studentA)

	relations := []struct {
		code  string
		label string
	}{
		{"father", "爸爸"},
		{"mother", "妈妈"},
		{"grandfather", "爷爷"},
		{"grandmother", "奶奶"},
		{"maternal_grandfather", "外公"},
		{"maternal_grandmother", "外婆"},
		{"uncle", "叔叔"},
		{"aunt", "阿姨"},
		{"other", "其他"},
	}
	seen := make(map[string]bool, len(relations))
	for _, rel := range relations {
		require.False(t, seen[rel.code], "关系 code 不得重复: %s", rel.code)
		seen[rel.code] = true

		resp, err := svc.CreateAuthorizedPerson(context.Background(), pcA, CreateAuthorizedPersonInput{
			Name: "关系-" + rel.code, Phone: "13800000000", Relation: rel.code,
		})
		require.NoError(t, err, "关系 code %q 必须通过校验", rel.code)
		id, ok := resp["id"].(uint64)
		require.True(t, ok)
		var saved domain.PickupAuthorization
		require.NoError(t, db.First(&saved, id).Error)
		assert.Equal(t, rel.code, saved.Relation, "落库必须是稳定代码")
		assert.Equal(t, rel.label, RelationLabel(domain.ParentRelation(rel.code)),
			"服务端关系标签映射必须覆盖 %q", rel.code)
	}
}

// TC-B07-004 未知关系值被拒绝且不落库。
func TestCreateAuthorizedPerson_RejectsUnknownRelation(t *testing.T) {
	db, svc := setupB07Fixture(t)
	studentA := testB07StudentA
	pcA := b07ResolveContext(t, svc, &studentA)

	var before int64
	require.NoError(t, db.Model(&domain.PickupAuthorization{}).
		Where("student_id = ?", testB07StudentA).Count(&before).Error)

	for _, bad := range []string{"cousin", "舅舅", "fathers", "FATHER"} {
		_, err := svc.CreateAuthorizedPerson(context.Background(), pcA, CreateAuthorizedPersonInput{
			Name: "非法关系", Phone: "13800000000", Relation: bad,
		})
		assert.ErrorIs(t, err, ErrParentInvalidParams, "未知关系值 %q 必须被拒", bad)
	}

	var after int64
	require.NoError(t, db.Model(&domain.PickupAuthorization{}).
		Where("student_id = ?", testB07StudentA).Count(&after).Error)
	assert.Equal(t, before, after, "被拒的关系值不得落库")
}

// TC-NEW-PKU-151 创建授权人拒绝无效手机号段，避免无效联系方式落库。
func TestCreateAuthorizedPerson_RejectsInvalidPhone(t *testing.T) {
	db, svc := setupB07Fixture(t)
	studentA := testB07StudentA
	pcA := b07ResolveContext(t, svc, &studentA)

	var before int64
	require.NoError(t, db.Model(&domain.PickupAuthorization{}).
		Where("student_id = ?", testB07StudentA).Count(&before).Error)

	for _, bad := range []string{"12345678901", "12800000000", "1380000000", "138000000000"} {
		_, err := svc.CreateAuthorizedPerson(context.Background(), pcA, CreateAuthorizedPersonInput{
			Name: "非法手机号", Phone: bad, Relation: "father",
		})
		assert.ErrorIs(t, err, ErrParentInvalidParams, "无效手机号 %q 必须被拒", bad)
	}

	var after int64
	require.NoError(t, db.Model(&domain.PickupAuthorization{}).
		Where("student_id = ?", testB07StudentA).Count(&after).Error)
	assert.Equal(t, before, after, "被拒的手机号不得落库")
}

// TC-NEW-PKU-152 编辑授权人同样拒绝无效手机号，且不改原值。
func TestUpdateAuthorizedPerson_RejectsInvalidPhone(t *testing.T) {
	db, svc := setupB07Fixture(t)
	studentA := testB07StudentA
	pcA := b07ResolveContext(t, svc, &studentA)

	_, err := svc.UpdateAuthorizedPerson(context.Background(), pcA, testB07AuthA,
		UpdateAuthorizedPersonInput{Phone: "12345678901"})
	assert.ErrorIs(t, err, ErrParentInvalidParams)

	var saved domain.PickupAuthorization
	require.NoError(t, db.First(&saved, testB07AuthA).Error)
	assert.Equal(t, "13800000001", saved.Phone, "被拒的编辑不得改库")
}

// TC-B07-005 编辑授权人同样校验关系：新 code 可改，未知值被拒且不改库。
func TestUpdateAuthorizedPerson_RelationValidation(t *testing.T) {
	db, svc := setupB07Fixture(t)
	studentA := testB07StudentA
	pcA := b07ResolveContext(t, svc, &studentA)

	_, err := svc.UpdateAuthorizedPerson(context.Background(), pcA, testB07AuthA,
		UpdateAuthorizedPersonInput{Relation: "maternal_grandfather"})
	require.NoError(t, err, "新增关系 code 必须可编辑")

	var saved domain.PickupAuthorization
	require.NoError(t, db.First(&saved, testB07AuthA).Error)
	assert.Equal(t, "maternal_grandfather", saved.Relation)

	_, err = svc.UpdateAuthorizedPerson(context.Background(), pcA, testB07AuthA,
		UpdateAuthorizedPersonInput{Relation: "cousin"})
	assert.ErrorIs(t, err, ErrParentInvalidParams, "未知关系值必须被拒")

	require.NoError(t, db.First(&saved, testB07AuthA).Error)
	assert.Equal(t, "maternal_grandfather", saved.Relation, "被拒的编辑不得改库")
}

// TC-B07-006 过渡兼容：旧版家长端提交中文标签，写入时归一化为代码；
// 存量中文行不迁移、不改写（历史数据保持原样）。
func TestCreateAuthorizedPerson_LegacyChineseRelationNormalized(t *testing.T) {
	db, svc := setupB07Fixture(t)
	studentA := testB07StudentA
	pcA := b07ResolveContext(t, svc, &studentA)

	labels := map[string]string{
		"爸爸": "father",
		"妈妈": "mother",
		"爷爷": "grandfather",
		"奶奶": "grandmother",
		"外公": "maternal_grandfather",
		"外婆": "maternal_grandmother",
		"叔叔": "uncle",
		"阿姨": "aunt",
		"其他": "other",
	}
	for label, code := range labels {
		resp, err := svc.CreateAuthorizedPerson(context.Background(), pcA, CreateAuthorizedPersonInput{
			Name: "旧页面-" + label, Phone: "13800000000", Relation: label,
		})
		require.NoError(t, err, "旧版中文标签 %q 在过渡期必须被接受", label)
		id, ok := resp["id"].(uint64)
		require.True(t, ok)
		var saved domain.PickupAuthorization
		require.NoError(t, db.First(&saved, id).Error)
		assert.Equal(t, code, saved.Relation, "中文标签 %q 必须归一化为代码落库", label)
	}
}

// TC-NEW-PKU-150 接送链路严格孩子上下文：多孩省略 student_id 必须报参数错误，
// 显式指定非本人孩子必须 403，不允许回退到第一个孩子。
func TestParentPickupResolveContext_StrictStudentResolution(t *testing.T) {
	db, svc := setupB07Fixture(t)
	studentA, studentB := testB07StudentA, testB07StudentB

	// 多孩 + 省略 student_id → 参数错误（不能回退第一个孩子）
	_, err := svc.ResolvePickupContext(context.Background(), testB07Parent, testB07KG, nil)
	assert.ErrorIs(t, err, ErrParentInvalidParams, "多孩家长省略 student_id 必须被拒")

	for _, tc := range []struct {
		id      uint64
		wantID  uint64
		wantErr error
	}{
		{studentA, studentA, nil},
		{studentB, studentB, nil},
		{999999999, 0, ErrParentForbidden},
	} {
		id := tc.id
		pc, err := svc.ResolvePickupContext(context.Background(), testB07Parent, testB07KG, &id)
		if tc.wantErr != nil {
			assert.ErrorIs(t, err, tc.wantErr, "student_id=%d 应被拒", tc.id)
			continue
		}
		require.NoError(t, err, "student_id=%d 应解析成功", tc.id)
		require.NotNil(t, pc.CurrentStudent)
		assert.Equal(t, tc.wantID, pc.CurrentStudent.ID)
	}

	// 单孩 + 省略 student_id → 自动取唯一孩子
	require.NoError(t, db.Unscoped().
		Where("student_id = ? AND user_id = ?", studentB, testB07Parent).
		Delete(&domain.StudentParent{}).Error)
	pc, err := svc.ResolvePickupContext(context.Background(), testB07Parent, testB07KG, nil)
	require.NoError(t, err, "单孩家长省略 student_id 必须可用")
	require.NotNil(t, pc.CurrentStudent)
	assert.Equal(t, studentA, pc.CurrentStudent.ID)
}

// TC-NEW-PKU-130 / TC-NEW-PKU-164 valid=1 只返回有效授权人，且排除 allow_pickup=false；
// 不带 valid 返回全部未删除记录。
func TestParentPickupListAuthorizedPersons_ValidOnly(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	validID := f.pf.makeAuthorization(t, "有效奶奶", 1, 1, nil)
	f.pf.makeAuthorization(t, "待审核阿姨", 0, 1, nil)
	f.pf.makeAuthorization(t, "已撤销爷爷", 1, 0, nil)
	expired := time.Now().Add(-time.Hour)
	f.pf.makeAuthorization(t, "已过期叔叔", 1, 1, &expired)
	disabledID := f.pf.makeAuthorization(t, "暂时不能接走", 1, 1, nil)
	require.NoError(t, f.pf.svc.db.Model(&domain.PickupAuthorization{}).
		Where("id = ?", disabledID).Update("allow_pickup", false).Error)

	all, err := f.svc.ListAuthorizedPersons(ctx(), f.pc, false, 1, 20)
	require.NoError(t, err)
	assert.Equal(t, int64(5), all["total"], "valid=0 应返回全部未删除授权人")

	only, err := f.svc.ListAuthorizedPersons(ctx(), f.pc, true, 1, 20)
	require.NoError(t, err)
	assert.Equal(t, int64(1), only["total"], "valid=1 只应返回有效授权人")
	list := only["list"].([]map[string]any)
	require.Len(t, list, 1)
	assert.Equal(t, validID, list[0]["id"])
	assert.Equal(t, "138****0000", list[0]["phone"], "家长端手机号必须脱敏")
	assert.Equal(t, int8(1), list[0]["review_status"])
	assert.Equal(t, "已通过", list[0]["review_status_label"])
}

// TC-NEW-PKU-131 创建授权人：expire_at 可选且非法值拒绝；新记录固定待审核；
// sms_code 仅接收不校验（#162 后短信验证另立切片，见契约 [GAP]）。
func TestParentPickupCreateAuthorizedPerson_ExpireAtAndReviewStatus(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)

	expire := time.Now().Add(24 * time.Hour).Truncate(time.Second)
	resp, err := f.svc.CreateAuthorizedPerson(ctx(), f.pc, CreateAuthorizedPersonInput{
		Name: "外婆", Phone: "13800000001", Relation: "外婆", AuthType: "temporary",
		ExpireAt: expire.Format(time.RFC3339), Avatar: "https://cdn.example.com/a.jpg",
		SmsCode: "123456",
	})
	require.NoError(t, err)
	assert.Equal(t, int8(0), resp["status"], "创建响应 status 为审核状态兼容字段")
	assert.Equal(t, int8(0), resp["review_status"])
	assert.Equal(t, "待审核", resp["review_status_label"])

	var saved domain.PickupAuthorization
	require.NoError(t, f.pf.svc.db.Where("id = ?", resp["id"]).First(&saved).Error)
	require.NotNil(t, saved.ExpireAt)
	assert.True(t, expire.Equal(*saved.ExpireAt), "expire_at 必须落库")
	assert.Equal(t, "maternal_grandmother", saved.Relation, "中文标签归一化为代码")
	assert.Equal(t, int8(domain.PickupReviewPending), saved.ReviewStatus)
	assert.NotEmpty(t, saved.Avatar)

	// 省略 expire_at → 长期有效
	respNoExpire, err := f.svc.CreateAuthorizedPerson(ctx(), f.pc, CreateAuthorizedPersonInput{
		Name: "爷爷", Phone: "13800000002", Relation: "grandfather",
	})
	require.NoError(t, err)
	var savedNoExpire domain.PickupAuthorization
	require.NoError(t, f.pf.svc.db.Where("id = ?", respNoExpire["id"]).First(&savedNoExpire).Error)
	assert.Nil(t, savedNoExpire.ExpireAt)

	// 非法 expire_at → 参数错误，不落库
	_, err = f.svc.CreateAuthorizedPerson(ctx(), f.pc, CreateAuthorizedPersonInput{
		Name: "叔叔", Phone: "13800000003", Relation: "uncle", ExpireAt: "2026-13-99T99:00:00Z",
	})
	assert.ErrorIs(t, err, ErrParentInvalidParams)
}

// TC-NEW-PKU-132 编辑实质字段触发重审并清空审核痕迹；只改开关不重审。
func TestParentPickupUpdateAuthorizedPerson_SubstantiveResetsReview(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)

	audited := time.Now().Add(-time.Hour)
	require.NoError(t, f.pf.svc.db.Model(&domain.PickupAuthorization{}).Where("id = ?", authID).
		Updates(map[string]any{"audited_at": audited, "audit_remark": "资料齐全"}).Error)

	// 仅改开关：不重审，审核痕迹保留
	allow := false
	resp, err := f.svc.UpdateAuthorizedPerson(ctx(), f.pc, authID, UpdateAuthorizedPersonInput{
		AllowViewRecord: &allow, NotifyOnPickup: &allow,
	})
	require.NoError(t, err)
	assert.Equal(t, int8(1), resp["review_status"])
	var saved domain.PickupAuthorization
	require.NoError(t, f.pf.svc.db.Where("id = ?", authID).First(&saved).Error)
	assert.Equal(t, int8(1), saved.ReviewStatus, "仅改开关不得重审")
	require.NotNil(t, saved.AuditedAt)
	assert.Equal(t, "资料齐全", saved.AuditRemark)
	assert.False(t, saved.AllowViewRecord)

	// 改手机号：实质字段 → 待审核 + 清空审核痕迹
	resp, err = f.svc.UpdateAuthorizedPerson(ctx(), f.pc, authID, UpdateAuthorizedPersonInput{
		Phone: "13900000009",
	})
	require.NoError(t, err)
	assert.Equal(t, int8(0), resp["review_status"])
	assert.Equal(t, "待审核", resp["review_status_label"])
	// 必须加载进全新结构体：GORM 复用非零结构体时不会把非空 *time.Time 刷成 NULL，
	// 会掩盖"已清空 audited_at"的事实（生产写入本身是正确的）。
	var cleared domain.PickupAuthorization
	require.NoError(t, f.pf.svc.db.Where("id = ?", authID).First(&cleared).Error)
	assert.Equal(t, "13900000009", cleared.Phone)
	assert.Equal(t, int8(domain.PickupReviewPending), cleared.ReviewStatus)
	assert.Nil(t, cleared.AuditedAt, "重审必须清空 audited_at")
	assert.Empty(t, cleared.AuditRemark, "重审必须清空 audit_remark")
}

// TC-NEW-PKU-133 编辑 expire_at 使其失效：今日指定同事务清空、凭证失效。
func TestParentPickupUpdateAuthorizedPerson_ExpireToPastClearsDesignation(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
	require.NoError(t, err)
	qr, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	require.Equal(t, "active", qr["state"])
	code := qr["qr_code"].(string)

	past := time.Now().Add(-time.Minute).Format(time.RFC3339)
	resp, err := f.svc.UpdateAuthorizedPerson(ctx(), f.pc, authID, UpdateAuthorizedPersonInput{ExpireAt: past})
	require.NoError(t, err)
	assert.Equal(t, int8(0), resp["review_status"], "修改 expire_at 属实质变更")

	var desigCount int64
	require.NoError(t, f.pf.svc.db.Unscoped().Model(&domain.PickupDailyDesignation{}).
		Where("student_id = ?", f.studentID).Count(&desigCount).Error)
	assert.Zero(t, desigCount, "授权失效后今日指定必须清空（含软删行）")

	var savedQR domain.PickupQRCode
	require.NoError(t, f.pf.svc.db.Where("code = ?", code).First(&savedQR).Error)
	assert.False(t, savedQR.IsActive, "授权失效后当日凭证必须作废")

	state, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	assert.Equal(t, "not_designated", state["state"])
}

// TC-NEW-PKU-162 关闭允许接走：今日指定清空、凭证失效，后续取码不得重新签发。
func TestParentPickupUpdateAuthorizedPerson_DisablePickupClearsDesignation(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
	require.NoError(t, err)
	qr, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	require.Equal(t, "active", qr["state"])
	code := qr["qr_code"].(string)

	allow := false
	resp, err := f.svc.UpdateAuthorizedPerson(ctx(), f.pc, authID, UpdateAuthorizedPersonInput{AllowPickup: &allow})
	require.NoError(t, err)
	assert.Equal(t, int8(1), resp["review_status"], "仅改开关不重新审核")

	var desigCount int64
	require.NoError(t, f.pf.svc.db.Unscoped().Model(&domain.PickupDailyDesignation{}).
		Where("student_id = ?", f.studentID).Count(&desigCount).Error)
	assert.Zero(t, desigCount, "关闭允许接走后今日指定必须清空")

	var savedQR domain.PickupQRCode
	require.NoError(t, f.pf.svc.db.Where("code = ?", code).First(&savedQR).Error)
	assert.False(t, savedQR.IsActive, "关闭允许接走后当日凭证必须作废")

	state, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	assert.Equal(t, "not_designated", state["state"])
}

// TC-NEW-PKU-077 历史脏数据出现未知 direction 时，今日状态/取码/指定必须报错而非按在园处理。
func TestPickup_RejectsUnknownHistoricalType(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	now := time.Now()
	for i, typ := range []domain.PickupType{domain.PickupTypeDropOff, domain.PickupType(99), domain.PickupTypeDropOff} {
		recordedAt := now.Add(time.Duration(i-2) * time.Minute)
		require.NoError(t, f.pf.svc.db.Create(&domain.PickupRecord{
			KindergartenID: testPickupKG,
			ClassID:        testPickupClass,
			StudentID:      f.studentID,
			Date:           now,
			Type:           typ,
			Method:         domain.PickupMethodManual,
			OperatorID:     testPickupOperatorID,
			RecordedAt:     recordedAt,
		}).Error)
	}

	_, err := f.svc.TodayPickupStatus(ctx(), f.pc)
	assert.Error(t, err, "今日状态不得把未知 direction 当成在园")
	_, err = f.svc.GetQRCode(ctx(), f.pc)
	assert.Error(t, err, "取码不得在未知 direction 上继续发码")
	_, err = f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
	assert.Error(t, err, "指定不得在未知 direction 上覆盖当日状态")
}

// TC-NEW-PKU-086 日末发码窗口关闭后不得签发已过期的 active 凭证。
func TestPickupCodeDayEnd_RejectsClosedWindow(t *testing.T) {
	loc := time.Local
	_, ok := pickupCodeDayEnd(time.Date(2026, 12, 8, 23, 59, 58, 0, loc))
	assert.True(t, ok, "当日结束前仍可发码")
	_, ok = pickupCodeDayEnd(time.Date(2026, 12, 8, 23, 59, 59, 500000000, loc))
	assert.False(t, ok, "23:59:59.5 已超过日末，不得再签发 active 码")
}

// TC-NEW-PKU-217 空更新编辑也必须返回锁前读取之后的最新审核状态。
func TestParentPickupUpdateAuthorizedPerson_NoOpReturnsLatestReviewStatus(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)

	readDone := make(chan struct{})
	releaseRead := make(chan struct{})
	var once sync.Once
	var releaseOnce sync.Once
	release := func() { releaseOnce.Do(func() { close(releaseRead) }) }
	const callbackName = "test:pause_parent_auth_read"
	require.NoError(t, f.pf.svc.db.Callback().Query().After("gorm:query").Register(callbackName, func(tx *gorm.DB) {
		if tx.Statement.Table == "pickup_authorizations" {
			once.Do(func() {
				close(readDone)
				<-releaseRead
			})
		}
	}))
	t.Cleanup(func() {
		release()
		_ = f.pf.svc.db.Callback().Query().Remove(callbackName)
	})

	type updateResult struct {
		resp map[string]any
		err  error
	}
	done := make(chan updateResult, 1)
	go func() {
		resp, err := f.svc.UpdateAuthorizedPerson(ctx(), f.pc, authID, UpdateAuthorizedPersonInput{})
		done <- updateResult{resp: resp, err: err}
	}()

	<-readDone
	require.NoError(t, f.pf.svc.db.Model(&domain.PickupAuthorization{}).Where("id = ?", authID).Updates(map[string]interface{}{
		"name":          "奶奶（李四）",
		"review_status": int8(domain.PickupReviewPending),
		"updated_at":    time.Now(),
	}).Error)
	release()

	result := <-done
	require.NoError(t, result.err)
	assert.Equal(t, int8(domain.PickupReviewPending), result.resp["review_status"], "空更新不得回传锁前旧审核状态")
	assert.Equal(t, "待审核", result.resp["review_status_label"])
}

// TC-NEW-PKU-085 编辑请求读快照后并发删除授权人，锁内复核必须返回 404 而非 500。
func TestParentPickupUpdateAuthorizedPerson_ConcurrentDeleteReturnsNotFound(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	tx := f.pf.svc.db.Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { _ = tx.Rollback().Error })
	require.NoError(t, tx.Exec("SELECT id FROM pickup_authorizations WHERE id = ? FOR UPDATE", authID).Error)

	allow := false
	done := make(chan error, 1)
	go func() {
		_, err := f.svc.UpdateAuthorizedPerson(ctx(), f.pc, authID, UpdateAuthorizedPersonInput{AllowViewRecord: &allow})
		done <- err
	}()

	select {
	case err := <-done:
		t.Fatalf("编辑应在授权行锁释放前等待，却提前返回: %v", err)
	case <-time.After(150 * time.Millisecond):
	}
	require.NoError(t, tx.Unscoped().Where("id = ?", authID).Delete(&domain.PickupAuthorization{}).Error)
	require.NoError(t, tx.Commit().Error)

	assert.ErrorIs(t, <-done, ErrParentNotFound, "并发删除后编辑必须按记录不存在处理")
}

// TC-NEW-PKU-211 并发实质编辑提交后，响应必须返回授权行锁内的最新审核状态。
func TestParentPickupUpdateAuthorizedPerson_ConcurrentEditReturnsLockedReviewStatus(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	tx := f.pf.svc.db.Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { _ = tx.Rollback().Error })
	require.NoError(t, tx.Exec("SELECT id FROM pickup_authorizations WHERE id = ? FOR UPDATE", authID).Error)

	allow := false
	type updateResult struct {
		resp map[string]any
		err  error
	}
	done := make(chan updateResult, 1)
	go func() {
		resp, err := f.svc.UpdateAuthorizedPerson(ctx(), f.pc, authID, UpdateAuthorizedPersonInput{AllowViewRecord: &allow})
		done <- updateResult{resp: resp, err: err}
	}()

	select {
	case result := <-done:
		t.Fatalf("编辑应在授权行锁释放前等待，却提前返回: %v", result.err)
	case <-time.After(150 * time.Millisecond):
	}
	// 模拟另一请求在 A 读取快照后提交实质编辑，将审核状态重置为待审核。
	require.NoError(t, tx.Model(&domain.PickupAuthorization{}).Where("id = ?", authID).Updates(map[string]interface{}{
		"name":          "奶奶（李四）",
		"review_status": int8(domain.PickupReviewPending),
		"audited_at":    nil,
		"audit_remark":  "",
	}).Error)
	require.NoError(t, tx.Commit().Error)

	result := <-done
	require.NoError(t, result.err)
	assert.Equal(t, int8(domain.PickupReviewPending), result.resp["review_status"], "响应必须返回锁内最新审核状态")
	assert.Equal(t, "待审核", result.resp["review_status_label"])
}

// TC-NEW-PKU-214 并发实质编辑已审核通过后，旧值回写仍须按锁内快照重新触发审核。
func TestParentPickupUpdateAuthorizedPerson_ConcurrentApprovedEditStillRequiresReview(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	tx := f.pf.svc.db.Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { _ = tx.Rollback().Error })
	require.NoError(t, tx.Exec("SELECT id FROM pickup_authorizations WHERE id = ? FOR UPDATE", authID).Error)

	type updateResult struct {
		resp map[string]any
		err  error
	}
	done := make(chan updateResult, 1)
	go func() {
		resp, err := f.svc.UpdateAuthorizedPerson(ctx(), f.pc, authID, UpdateAuthorizedPersonInput{Name: "奶奶（张三）"})
		done <- updateResult{resp: resp, err: err}
	}()

	select {
	case result := <-done:
		t.Fatalf("编辑应在授权行锁释放前等待，却提前返回: %v", result.err)
	case <-time.After(150 * time.Millisecond):
	}
	// B 在 A 读快照后改名并审核通过；A 再提交旧名，必须相对锁内快照判定为实质变更。
	require.NoError(t, tx.Model(&domain.PickupAuthorization{}).Where("id = ?", authID).Updates(map[string]interface{}{
		"name":          "奶奶（李四）",
		"review_status": int8(domain.PickupReviewApproved),
		"audited_at":    time.Now(),
		"audit_remark":  "已审核",
	}).Error)
	require.NoError(t, tx.Commit().Error)

	result := <-done
	require.NoError(t, result.err)
	assert.Equal(t, int8(domain.PickupReviewPending), result.resp["review_status"], "旧值回写必须重新触发审核")
	var saved domain.PickupAuthorization
	require.NoError(t, f.pf.svc.db.Where("id = ?", authID).First(&saved).Error)
	assert.Equal(t, int8(domain.PickupReviewPending), saved.ReviewStatus)
	assert.Nil(t, saved.AuditedAt)
	assert.Empty(t, saved.AuditRemark)
}

func TestParentPickupDeleteAuthorizedPerson_UsesCurrentBusinessDay(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	loc := shanghaiLoc()
	yesterday := time.Date(2026, 12, 8, 23, 59, 59, 0, loc)
	today := time.Date(2026, 12, 9, 0, 0, 1, 0, loc)
	var clock atomic.Value
	clock.Store(today)
	f.svc.pickupClock = func() time.Time { return clock.Load().(time.Time) }
	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
	require.NoError(t, err)
	qr, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	code := qr["qr_code"].(string)

	// 请求发起时为昨日，拿锁后时钟进入今日；清理必须按锁内当前业务日执行。
	clock.Store(yesterday)
	tx := f.pf.svc.db.Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { _ = tx.Rollback().Error })
	require.NoError(t, tx.Exec("SELECT id FROM pickup_authorizations WHERE id = ? FOR UPDATE", authID).Error)

	done := make(chan error, 1)
	go func() {
		deleted, err := f.pf.svc.pickup.DeleteAuthorizationCascade(
			ctx(), f.studentID, authID, func() time.Time { return clock.Load().(time.Time) },
		)
		if err == nil && !deleted {
			err = ErrParentNotFound
		}
		done <- err
	}()

	select {
	case err := <-done:
		t.Fatalf("删除应在授权行锁释放前等待，却提前返回: %v", err)
	case <-time.After(150 * time.Millisecond):
	}
	clock.Store(today)
	require.NoError(t, tx.Commit().Error)
	require.NoError(t, <-done)

	var desigCount int64
	require.NoError(t, f.pf.svc.db.Unscoped().Model(&domain.PickupDailyDesignation{}).
		Where("student_id = ? AND date = ?", f.studentID, today.Format("2006-01-02")).
		Count(&desigCount).Error)
	assert.Zero(t, desigCount, "跨午夜删除必须清理锁内当天的指定")

	var savedQR domain.PickupQRCode
	require.NoError(t, f.pf.svc.db.Where("code = ?", code).First(&savedQR).Error)
	assert.False(t, savedQR.IsActive, "跨午夜删除必须作废锁内当天的凭证")
}

func TestParentPickupUpdateAuthorizedPerson_RechecksValidityAfterLock(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
	require.NoError(t, err)
	qr, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	code := qr["qr_code"].(string)

	// 请求发起时授权仍有效；等待授权行锁期间过期后，仓库必须按拿锁时间重算 cascade。
	require.NoError(t, f.pf.svc.db.Model(&domain.PickupAuthorization{}).
		Where("id = ?", authID).Update("expire_at", time.Now().Add(500*time.Millisecond)).Error)
	tx := f.pf.svc.db.Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { _ = tx.Rollback().Error })
	require.NoError(t, tx.Exec("SELECT id FROM pickup_authorizations WHERE id = ? FOR UPDATE", authID).Error)

	releaseClock := make(chan struct{})
	done := make(chan error, 1)
	go func() {
		_, err := f.pf.svc.pickup.UpdateAuthorizationFieldsCascade(
			ctx(), f.studentID, authID,
			map[string]interface{}{"allow_view_record": false, "updated_at": time.Now()},
			func() time.Time {
				<-releaseClock
				return time.Now()
			},
		)
		done <- err
	}()

	select {
	case err := <-done:
		t.Fatalf("更新应在授权行锁释放前等待，却提前返回: %v", err)
	case <-time.After(150 * time.Millisecond):
	}
	time.Sleep(800 * time.Millisecond)
	close(releaseClock)
	require.NoError(t, tx.Commit().Error)
	require.NoError(t, <-done)

	var desigCount int64
	require.NoError(t, f.pf.svc.db.Unscoped().Model(&domain.PickupDailyDesignation{}).
		Where("student_id = ? AND date = ?", f.studentID, time.Now().Format("2006-01-02")).
		Count(&desigCount).Error)
	assert.Zero(t, desigCount, "锁等待期间授权过期后必须清理今日指定")

	var savedQR domain.PickupQRCode
	require.NoError(t, f.pf.svc.db.Where("code = ?", code).First(&savedQR).Error)
	assert.False(t, savedQR.IsActive, "锁等待期间授权过期后必须作废凭证")
}

// TC-NEW-PKU-134 删除授权人级联：仅当被删者是今日指定人时硬删当日指定
// 并失效凭证；非指定人删除不影响；删除后同日可重新指定；重复删除 404。
func TestParentPickupDeleteAuthorizedPerson_CascadeDesignationAndQR(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authA := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	authB := f.pf.makeAuthorization(t, "爷爷（李四）", 1, 1, nil)
	authC := f.pf.makeAuthorization(t, "外婆（王五）", 1, 1, nil)

	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authA})
	require.NoError(t, err)
	qr, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	require.Equal(t, "active", qr["state"])
	code := qr["qr_code"].(string)

	// 删非指定人：指定与凭证原样保留
	require.NoError(t, f.svc.DeleteAuthorizedPerson(ctx(), f.pc, authC))
	desig, err := f.pf.svc.pickup.FindDailyDesignation(ctx(), f.studentID, time.Now())
	require.NoError(t, err)
	require.NotNil(t, desig)
	assert.Equal(t, authA, desig.AuthorizationID)
	var savedQR domain.PickupQRCode
	require.NoError(t, f.pf.svc.db.Where("code = ?", code).First(&savedQR).Error)
	assert.True(t, savedQR.IsActive, "删除非指定人不得影响凭证")

	// 删今日指定人：当日指定硬删（Unscoped 计数为 0）+ 凭证失效
	require.NoError(t, f.svc.DeleteAuthorizedPerson(ctx(), f.pc, authA))
	var desigCount int64
	require.NoError(t, f.pf.svc.db.Unscoped().Model(&domain.PickupDailyDesignation{}).
		Where("student_id = ?", f.studentID).Count(&desigCount).Error)
	assert.Zero(t, desigCount, "当日指定必须硬删，否则同日重指定会撞唯一键")
	require.NoError(t, f.pf.svc.db.Where("code = ?", code).First(&savedQR).Error)
	assert.False(t, savedQR.IsActive, "删除指定人后凭证必须作废")

	state, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	assert.Equal(t, "not_designated", state["state"])

	// 被删授权人不可再指定；同日可重新指定另一人（唯一键无残留）
	_, err = f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authA})
	assert.ErrorIs(t, err, ErrParentForbidden)
	_, err = f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authB})
	require.NoError(t, err, "删除当日指定人后必须可在同一天重新指定")

	// 重复删除 → ErrParentNotFound（handler 映射 404）
	assert.ErrorIs(t, f.svc.DeleteAuthorizedPerson(ctx(), f.pc, authA), ErrParentNotFound)
}
