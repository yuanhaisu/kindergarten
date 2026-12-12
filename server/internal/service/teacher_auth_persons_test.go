package service

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
)

// ==================== StudentAuthorizedPersons ====================

// 场景：返回有效授权人（TC-NEW-PKU-AUTH-001）；TC-NEW-PKU-160 手机号必须脱敏。
func TestStudentAuthorizedPersons_ReturnsValid(t *testing.T) {
	f := newPickupFixture(t, "00:00", testPickupClass)
	f.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)           // 有效
	authID := f.makeAuthorization(t, "爸爸（王明）", 1, 1, nil) // 有效

	result, err := f.svc.StudentAuthorizedPersons(ctx(), f.tc, f.studentID)
	require.NoError(t, err)
	list, ok := result["list"].([]map[string]any)
	require.True(t, ok)
	assert.Equal(t, 2, len(list))
	assert.Equal(t, 2, result["total"])
	_ = authID

	// 验证字段存在；手机号必须脱敏（老师端无需看到完整号码）
	for _, item := range list {
		assert.NotEmpty(t, item["id"])
		assert.NotEmpty(t, item["name"])
		assert.NotEmpty(t, item["relation"])
		assert.NotEmpty(t, item["auth_type"])
		assert.Equal(t, "138****0000", item["phone"], "老师端授权人手机号必须脱敏")
	}
}

// TC-NEW-PKU-161 过期过滤必须落在 SQL 层（老师选人列表 limit 内不得被过期行挤占）。
// 服务层另有内存兜底过滤，这里直接验证仓库口径。
func TestTeacherAuthPersons_ValidOnlyFiltersExpiredInSQL(t *testing.T) {
	f := newPickupFixture(t, "00:00", testPickupClass)
	validID := f.makeAuthorization(t, "有效奶奶", 1, 1, nil)
	past := time.Now().Add(-time.Hour)
	f.makeAuthorization(t, "过期一号", 1, 1, &past)
	f.makeAuthorization(t, "过期二号", 1, 1, &past)
	f.makeAuthorization(t, "待审核", 0, 1, nil)

	rows, total, err := f.svc.pickup.ListAuthorizationsByStudentIDs(
		ctx(), testPickupKG, []uint64{f.studentID}, true, time.Now(), 0, 50)
	require.NoError(t, err)
	assert.Equal(t, int64(1), total)
	require.Len(t, rows, 1)
	assert.Equal(t, validID, rows[0].ID)

	all, totalAll, err := f.svc.pickup.ListAuthorizationsByStudentIDs(
		ctx(), testPickupKG, []uint64{f.studentID}, false, time.Now(), 0, 50)
	require.NoError(t, err)
	assert.Equal(t, int64(4), totalAll)
	assert.Len(t, all, 4)
}

// 场景：过滤未审核/已撤销/已过期（TC-NEW-PKU-AUTH-002）
func TestStudentAuthorizedPersons_FiltersInvalid(t *testing.T) {
	f := newPickupFixture(t, "00:00", testPickupClass)

	// 有效
	f.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	// 未审核（review_status=0）
	f.makeAuthorization(t, "待审核阿姨", 0, 1, nil)
	// 已撤销（status=0）
	f.makeAuthorization(t, "已撤销爷爷", 1, 0, nil)
	// 已过期
	expired := yesterdayEnd()
	f.makeAuthorization(t, "过期叔叔", 1, 1, &expired)

	result, err := f.svc.StudentAuthorizedPersons(ctx(), f.tc, f.studentID)
	require.NoError(t, err)
	list := result["list"].([]map[string]any)

	// 只有 1 条有效
	require.Equal(t, 1, len(list), "只应返回有效授权人")
	assert.Equal(t, "奶奶（张三）", list[0]["name"])
	assert.Equal(t, 1, result["total"])
}

// TC-NEW-PKU-244 关闭允许接走（allow_pickup=false）的授权人即使审核通过且未过期，
// 也不得进入教师选人列表；与 overview 的 authorized_person_list 同口径。
func TestStudentAuthorizedPersons_FiltersPickupDisallowed(t *testing.T) {
	f := newPickupFixture(t, "00:00", testPickupClass)
	f.makeAuthorization(t, "有效奶奶（张三）", 1, 1, nil)
	disabledID := f.makeAuthorization(t, "关闭允许接走（王芳）", 1, 1, nil)
	require.NoError(t, f.svc.db.Model(&domain.PickupAuthorization{}).
		Where("id = ?", disabledID).Update("allow_pickup", false).Error)

	result, err := f.svc.StudentAuthorizedPersons(ctx(), f.tc, f.studentID)
	require.NoError(t, err)
	list := result["list"].([]map[string]any)

	require.Equal(t, 1, len(list), "allow_pickup=false 的授权人必须被排除")
	assert.Equal(t, "有效奶奶（张三）", list[0]["name"])
	assert.Equal(t, 1, result["total"])
}

// 场景：空列表（TC-NEW-PKU-AUTH-003）
func TestStudentAuthorizedPersons_EmptyList(t *testing.T) {
	f := newPickupFixture(t, "00:00", testPickupClass)

	result, err := f.svc.StudentAuthorizedPersons(ctx(), f.tc, f.studentID)
	require.NoError(t, err)
	list := result["list"].([]map[string]any)
	assert.Equal(t, 0, len(list))
	assert.Equal(t, 0, result["total"])
}

// 场景：学生不属于本班被拒
func TestStudentAuthorizedPersons_DeniesOtherClass(t *testing.T) {
	f := newPickupFixture(t, "00:00", testPickupClass)

	// 用另一个班的 tc 查本班学生
	otherTC := &TeacherPortalContext{
		UserID:         testPickupOperatorID,
		KindergartenID: testPickupKG,
		ClassID:        testPickupClass2, // 不同班
	}
	_, err := f.svc.StudentAuthorizedPersons(ctx(), otherTC, f.studentID)
	assert.Error(t, err)
	assert.Contains(t, err.Error(), "不属于本班")
}
