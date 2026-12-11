package service

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/config"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/testutil/testdb"
)

// #315：工作台邀请 sheet 复用真实班级学生接口，不从前端编造学号或绑定摘要。
// 只接受显式隔离测试 DSN；缺少时直接失败，绝不回退开发库。
func TestTeacherClassStudents_IncludesInviteRosterFields(t *testing.T) {
	if strings.TrimSpace(os.Getenv(testdb.TestDSNEnv)) == "" {
		t.Fatalf("必须显式设置 %s 指向独立测试库；本测试禁止回退开发库", testdb.TestDSNEnv)
	}
	db := testdb.Open(t)
	ctx := context.Background()

	const (
		kgID          uint64 = 315001
		otherKGID     uint64 = 315002
		classID       uint64 = 315010
		otherClassID  uint64 = 315011
		studentID     uint64 = 315020
		unboundID     uint64 = 315021
		otherStudent  uint64 = 315022
		fatherID      uint64 = 315030
		motherID      uint64 = 315031
		grandmotherID uint64 = 315032
	)

	cleanup := func() {
		assert.NoError(t, db.Unscoped().Where("student_id BETWEEN ? AND ?", uint64(315020), uint64(315022)).Delete(&domain.StudentParent{}).Error)
		for _, model := range []any{&domain.Student{}, &domain.User{}, &domain.Class{}, &domain.Kindergarten{}} {
			assert.NoError(t, db.Unscoped().Where("id BETWEEN ? AND ?", uint64(315001), uint64(315099)).Delete(model).Error)
		}
	}
	cleanup()
	t.Cleanup(cleanup)

	require.NoError(t, db.Create(&domain.Kindergarten{BaseModel: domain.BaseModel{ID: kgID}, Name: "测试园所-工作台邀请"}).Error)
	require.NoError(t, db.Create(&domain.Kindergarten{BaseModel: domain.BaseModel{ID: otherKGID}, Name: "测试园所-他园"}).Error)
	require.NoError(t, db.Create(&domain.Class{BaseModel: domain.BaseModel{ID: classID}, KindergartenID: kgID, Name: "工作台测试班", Grade: "小班", Status: 1}).Error)
	require.NoError(t, db.Create(&domain.Class{BaseModel: domain.BaseModel{ID: otherClassID}, KindergartenID: otherKGID, Name: "他园测试班", Grade: "小班", Status: 1}).Error)

	users := []domain.User{
		{BaseModel: domain.BaseModel{ID: fatherID}, Nickname: "爸爸-绑定", Phone: "13831503001", PasswordHash: "x"},
		{BaseModel: domain.BaseModel{ID: motherID}, Nickname: "妈妈-绑定", Phone: "13831503002", PasswordHash: "x"},
		{BaseModel: domain.BaseModel{ID: grandmotherID}, Nickname: "奶奶-绑定", Phone: "13831503003", PasswordHash: "x"},
	}
	for i := range users {
		require.NoError(t, db.Create(&users[i]).Error)
	}
	validDate := time.Date(2021, 6, 1, 0, 0, 0, 0, time.UTC)
	students := []domain.Student{
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: studentID}}, KindergartenID: kgID, ClassID: classID, Name: "朵朵", StudentNo: "2025001", Status: 1, Birthday: validDate, EnrollDate: validDate},
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: unboundID}}, KindergartenID: kgID, ClassID: classID, Name: "果果", StudentNo: "2025002", Status: 1, Birthday: validDate, EnrollDate: validDate},
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: otherStudent}}, KindergartenID: otherKGID, ClassID: otherClassID, Name: "他园孩子", StudentNo: "2025003", Status: 1, Birthday: validDate, EnrollDate: validDate},
	}
	for i := range students {
		require.False(t, students[i].Birthday.IsZero(), "学生 fixture 必须提供合法生日")
		require.False(t, students[i].EnrollDate.IsZero(), "学生 fixture 必须提供合法入园日期")
		require.NoError(t, db.Create(&students[i]).Error)
	}
	var persistedDates struct {
		Birthday   time.Time `gorm:"column:birthday"`
		EnrollDate time.Time `gorm:"column:enroll_date"`
	}
	require.NoError(t, db.Raw("SELECT birthday, enroll_date FROM students WHERE id = ?", studentID).Scan(&persistedDates).Error)
	assert.False(t, persistedDates.Birthday.IsZero(), "落库生日不得为零日期")
	assert.False(t, persistedDates.EnrollDate.IsZero(), "落库入园日期不得为零日期")
	binds := []domain.StudentParent{
		{StudentID: studentID, UserID: fatherID, Relation: domain.RelationFather, IsPrimary: true},
		{StudentID: studentID, UserID: motherID, Relation: domain.RelationMother},
		{StudentID: studentID, UserID: grandmotherID, Relation: domain.RelationGrandmother},
	}
	for i := range binds {
		require.NoError(t, db.Create(&binds[i]).Error)
	}

	svc := NewTeacherPortalService(db, nil, repository.NewPickupRepo(db), nil, nil, nil, config.FaceConfig{})
	tc := &TeacherPortalContext{UserID: 315030, KindergartenID: kgID, ClassID: classID}
	data, err := svc.ClassStudents(ctx, tc)
	require.NoError(t, err)
	list, ok := data["list"].([]map[string]any)
	require.True(t, ok)
	byID := make(map[uint64]map[string]any, len(list))
	for _, item := range list {
		id, _ := item["student_id"].(uint64)
		byID[id] = item
	}

	bound := byID[studentID]
	require.NotNil(t, bound)
	assert.Equal(t, "2025001", bound["student_no"])
	assert.EqualValues(t, 3, bound["bound_parent_count"])
	primary, ok := bound["primary_parent"].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, "爸爸-绑定", primary["name"])
	assert.Equal(t, "father", primary["relation"])
	assert.Equal(t, "爸爸", primary["relation_label"])

	unbound := byID[unboundID]
	require.NotNil(t, unbound)
	assert.Equal(t, "2025002", unbound["student_no"])
	assert.EqualValues(t, 0, unbound["bound_parent_count"])
	assert.Nil(t, unbound["primary_parent"])
	assert.NotContains(t, byID, otherStudent, "邀请名单不得混入他园学生")
}
