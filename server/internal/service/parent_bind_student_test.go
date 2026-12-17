package service

// 家长加绑孩子的契约回归（TC-PRN-AUTH-003 / TC-PRN-STD-003）：
//   - 刚绑完手机号、还没有任何孩子关系的家长也能绑定（ResolveBindContext 不要求已有孩子）
//   - 学号不存在 / 已绑定 / 格式错误必须可区分
//   - 响应必须是契约里的 { student{...}, created_at }，不是旧的扁平字段

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"

	"kindergarten-server/internal/config"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

const (
	testBindKG       uint64 = 991301
	testBindClass    uint64 = 991302
	testBindStudent  uint64 = 991303
	testBindParent   uint64 = 991304
	testBindOtherKG  uint64 = 991305
	testBindOtherCls uint64 = 991306
	testBindOtherStu uint64 = 991300
)

func openBindTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	cfgPath := filepath.Join("..", "..", "configs", "app.ini")
	if _, err := os.Stat(cfgPath); err != nil {
		t.Skipf("跳过：找不到 %s（本地无 DB 配置）", cfgPath)
	}
	cfg, err := config.Load(cfgPath)
	require.NoError(t, err)
	if cfg.MySQL.DSN == "" {
		t.Skip("跳过：MySQL DSN 为空")
	}
	db, err := gorm.Open(mysql.Open(cfg.MySQL.DSN), &gorm.Config{
		Logger: gormlogger.Default.LogMode(gormlogger.Silent),
	})
	require.NoError(t, err)
	closeServiceTestDB(t, db)
	return db
}

func cleanBindFixture(db *gorm.DB) {
	db.Unscoped().Where("student_id IN ?", []uint64{testBindStudent, testBindOtherStu}).Delete(&domain.StudentParent{})
	db.Unscoped().Where("user_id = ? AND kindergarten_id = ?", testBindParent, testBindKG).Delete(&domain.UserRole{})
	db.Unscoped().Where("id IN ?", []uint64{testBindStudent, testBindOtherStu}).Delete(&domain.Student{})
	db.Unscoped().Where("id IN ?", []uint64{testBindClass, testBindOtherCls}).Delete(&domain.Class{})
	db.Unscoped().Where("id = ?", testBindParent).Delete(&domain.User{})
	db.Unscoped().Where("id IN ?", []uint64{testBindKG, testBindOtherKG}).Delete(&domain.Kindergarten{})
}

func setupBindFixture(t *testing.T) (*gorm.DB, *ParentPortalService) {
	t.Helper()
	db := openBindTestDB(t)
	cleanBindFixture(db)
	t.Cleanup(func() { cleanBindFixture(db) })

	require.NoError(t, db.Create(&domain.User{
		BaseModel: domain.BaseModel{ID: testBindParent}, Nickname: "加绑回归家长", PasswordHash: "x",
	}).Error)
	require.NoError(t, db.Create(&domain.Kindergarten{
		BaseModel: domain.BaseModel{ID: testBindKG}, Name: "测试园所-加绑回归",
	}).Error)
	require.NoError(t, db.Create(&domain.Class{
		BaseModel: domain.BaseModel{ID: testBindClass}, KindergartenID: testBindKG,
		Name: "加绑回归班", Grade: "小班", Status: 1,
	}).Error)

	birthday := time.Date(2021, 9, 8, 0, 0, 0, 0, time.Local)
	require.NoError(t, db.Create(&domain.Student{
		SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testBindStudent}},
		KindergartenID:  testBindKG, ClassID: testBindClass, Name: "乐乐", StudentNo: "2025001",
		Status: 1, Birthday: birthday, EnrollDate: birthday,
	}).Error)

	// 另一个园所的同一学号：绑定必须按本园过滤，不能串到 B 园的学生。
	require.NoError(t, db.Create(&domain.Kindergarten{
		BaseModel: domain.BaseModel{ID: testBindOtherKG}, Name: "测试园所-加绑回归B",
	}).Error)
	require.NoError(t, db.Create(&domain.Class{
		BaseModel: domain.BaseModel{ID: testBindOtherCls}, KindergartenID: testBindOtherKG,
		Name: "加绑回归B班", Grade: "小班", Status: 1,
	}).Error)
	require.NoError(t, db.Create(&domain.Student{
		SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testBindOtherStu}},
		KindergartenID:  testBindOtherKG, ClassID: testBindOtherCls, Name: "B园乐乐", StudentNo: "2025001",
		Status: 1, Birthday: birthday, EnrollDate: birthday,
	}).Error)

	kgID := testBindKG
	require.NoError(t, db.Create(&domain.UserRole{
		UserID: testBindParent, Role: "parent", KindergartenID: &kgID,
	}).Error)

	svc := NewParentPortalService(db,
		repository.NewParentRepo(db), repository.NewUserRoleRepo(db),
		repository.NewStudentRepo(db), repository.NewClassRepo(db),
		repository.NewPickupRepo(db), repository.NewCalendarRepo(db),
		repository.NewNoticeRepo(db))
	return db, svc
}

func TestParentBindStudent_NoExistingChildren(t *testing.T) {
	db, svc := setupBindFixture(t)
	ctx := context.Background()

	// 关键回归：账号还没有任何 StudentParent 时，也要能拿到绑定上下文。
	pc, err := svc.ResolveBindContext(ctx, testBindParent, testBindKG)
	require.NoError(t, err, "家长角色存在但尚无孩子时，加绑上下文不能失败")

	// 列表接口同样要允许零孩子：返回空列表，而不是 403。
	empty, err := svc.ResolveContextAllowEmpty(ctx, testBindParent, testBindKG, nil)
	require.NoError(t, err)
	assert.Empty(t, empty.Students)
	assert.Nil(t, empty.CurrentStudent)

	data, err := svc.BindStudent(ctx, pc, "2025001")
	require.NoError(t, err)

	student, ok := data["student"].(map[string]any)
	require.True(t, ok, "响应必须是契约里的 student 对象")
	assert.Equal(t, testBindStudent, student["id"])
	assert.Equal(t, "乐乐", student["name"])
	assert.Equal(t, "加绑回归班", student["class_name"])
	assert.Equal(t, "other", student["relation"])
	assert.NotEmpty(t, data["created_at"])

	var sp domain.StudentParent
	require.NoError(t, db.Where("student_id = ? AND user_id = ?", testBindStudent, testBindParent).First(&sp).Error)
	assert.Equal(t, domain.RelationOther, sp.Relation)

	// 跨园隔离：同号学生在 B 园，本园家长不能绑定 B 园学生。
	var otherCount int64
	require.NoError(t, db.Model(&domain.StudentParent{}).
		Where("student_id = ? AND user_id = ?", testBindOtherStu, testBindParent).
		Count(&otherCount).Error)
	assert.Zero(t, otherCount)

	// 两园同号。解除本园关系后必须能恢复同一行，不能占用另一园的关系。
	require.ErrorIs(t, svc.UnbindStudent(ctx, pc, testBindOtherStu), ErrParentNotFound)
	require.NoError(t, svc.UnbindStudent(ctx, pc, testBindStudent))
	_, err = svc.BindStudent(ctx, pc, "2025001")
	require.NoError(t, err)
	var restored domain.StudentParent
	require.NoError(t, db.Where("student_id = ? AND user_id = ?", testBindStudent, testBindParent).First(&restored).Error)
	require.Equal(t, sp.ID, restored.ID)
	require.False(t, restored.IsPrimary)
}

func TestParentBindStudent_ErrorsAreDistinct(t *testing.T) {
	_, svc := setupBindFixture(t)
	ctx := context.Background()
	pc, err := svc.ResolveBindContext(ctx, testBindParent, testBindKG)
	require.NoError(t, err)

	_, err = svc.BindStudent(ctx, pc, "9999999")
	assert.ErrorIs(t, err, ErrParentStudentNotFound, "学号不存在必须与已绑定区分")

	_, err = svc.BindStudent(ctx, pc, "2025001")
	require.NoError(t, err)
	_, err = svc.BindStudent(ctx, pc, "2025001")
	assert.ErrorIs(t, err, ErrParentStudentAlreadyBound, "重复绑定必须与不存在区分")

	for _, invalid := range []string{"", "   ", "2025 001", "中文", string(make([]byte, 33))} {
		_, err = svc.BindStudent(ctx, pc, invalid)
		assert.ErrorIs(t, err, ErrParentInvalidParams, "非法学号必须被服务端挡住: %q", invalid)
	}
}
