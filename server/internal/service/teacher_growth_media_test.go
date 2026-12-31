package service

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/testutil/testdb"
)

// 覆盖成长记录媒体入参的纯判定（TC-NEW-GMP-0010/0011 的规则前置、specs/growth-media-pipeline）。
// 存在性与占用校验在真实 MySQL 上验证。

func TestValidateGrowthMediaPart_EmptyIsValid(t *testing.T) {
	ids, err := validateGrowthMediaPart(nil, nil)
	assert.NoError(t, err, "空数组合法（无附件记录）")
	assert.Nil(t, ids)
	ids, err = validateGrowthMediaPart([]MediaInput{}, map[uint64]bool{})
	assert.NoError(t, err)
	assert.Nil(t, ids)
}

func TestValidateGrowthMediaPart_OverLimitRejected(t *testing.T) {
	items := make([]MediaInput, 21)
	for i := range items {
		items[i] = MediaInput{FileID: uint64(i + 1)}
	}
	_, err := validateGrowthMediaPart(items, nil)
	assert.ErrorIs(t, err, ErrTeacherInvalidParams, "超过上限 20 必须拒绝")
}

func TestValidateGrowthMediaPart_AtLimitAccepted(t *testing.T) {
	items := make([]MediaInput, 20)
	for i := range items {
		items[i] = MediaInput{FileID: uint64(i + 1)}
	}
	ids, err := validateGrowthMediaPart(items, nil)
	assert.NoError(t, err, "恰好 20 合法")
	assert.Len(t, ids, 20)
}

func TestValidateGrowthMediaPart_ForeignMediaIDRejected(t *testing.T) {
	mine := map[uint64]bool{11: true, 12: true}
	items := []MediaInput{{ID: 99, FileID: 7}} // 99 不属于本记录
	_, err := validateGrowthMediaPart(items, mine)
	assert.ErrorIs(t, err, ErrTeacherInvalidParams, "编辑态引用非本记录 media.id 必须拒绝")
}

func TestValidateGrowthMediaPart_OwnMediaIDAccepted(t *testing.T) {
	mine := map[uint64]bool{11: true}
	items := []MediaInput{{ID: 11, FileID: 7, RefDesc: "保留项"}}
	ids, err := validateGrowthMediaPart(items, mine)
	assert.NoError(t, err)
	assert.True(t, ids[7], "本记录媒体可保留")
}

func TestValidateGrowthMediaPart_FileIDsDeduped(t *testing.T) {
	items := []MediaInput{{FileID: 5}, {FileID: 5}, {FileID: 6}}
	ids, err := validateGrowthMediaPart(items, nil)
	assert.NoError(t, err)
	assert.Len(t, ids, 2, "重复 file_id 去重后送校验")
}

func TestTeacherGrowthMediaValidation(t *testing.T) {
	tx := testdb.Open(t).Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { assert.NoError(t, tx.Rollback().Error) })

	user := domain.User{Nickname: "成长媒体校验夹具"}
	require.NoError(t, tx.Create(&user).Error)
	newFile := func(url string) domain.File {
		t.Helper()
		f := domain.File{UserID: user.ID, BizType: "growth", FileType: "image", FileURL: url}
		require.NoError(t, tx.Create(&f).Error)
		return f
	}
	newMedia := func(url string, logID *uint64) domain.GrowthMedia {
		t.Helper()
		m := domain.GrowthMedia{
			KindergartenID: 1, ClassID: 1, UploaderID: user.ID,
			FileType: "image", FileURL: url, LogID: logID,
		}
		require.NoError(t, tx.Create(&m).Error)
		return m
	}

	const prefix = "test/growth-media-validation/"
	logID, otherLogID := uint64(990201), uint64(990202)
	available := newFile(prefix + "available")
	duplicateURL := newFile(available.FileURL)
	ownFile := newFile(prefix + "own")
	ownMedia := newMedia(ownFile.FileURL, &logID)
	unboundFile := newFile(prefix + "unbound")
	newMedia(unboundFile.FileURL, nil)
	deletedMediaFile := newFile(prefix + "removed-reference")
	deletedMedia := newMedia(deletedMediaFile.FileURL, &otherLogID)
	require.NoError(t, tx.Delete(&deletedMedia).Error)
	missingFile := newFile(prefix + "missing-file")
	require.NoError(t, tx.Unscoped().Delete(&missingFile).Error)
	deletedFile := newFile(prefix + "deleted-file")
	require.NoError(t, tx.Delete(&deletedFile).Error)
	usedFile := newFile(prefix + "café")
	foreignMedia := newMedia(prefix+"CAFE", &otherLogID)
	require.NoError(t, tx.Model(&foreignMedia).Updates(map[string]any{"kindergarten_id": 2, "class_id": 2}).Error)
	spaceFile := newFile(usedFile.FileURL + " ")
	emptyURL := newFile("")
	newMedia(emptyURL.FileURL, &otherLogID)
	nullURL := newFile("")
	require.NoError(t, tx.Model(&nullURL).UpdateColumn("file_url", nil).Error)

	svc := &TeacherPortalService{}
	for _, tc := range []struct {
		name    string
		items   []MediaInput
		invalid bool
	}{
		{
			name: "duplicate IDs and URLs, detached and deleted references",
			items: []MediaInput{
				{FileID: available.ID}, {FileID: available.ID}, {FileID: duplicateURL.ID},
				{FileID: unboundFile.ID}, {FileID: deletedMediaFile.ID},
			},
		},
		{name: "own media with the same file", items: []MediaInput{{ID: ownMedia.ID, FileID: ownFile.ID}}},
		{name: "own media without new file", items: []MediaInput{{ID: ownMedia.ID}}},
		{name: "foreign media ID", items: []MediaInput{{ID: foreignMedia.ID, FileID: available.ID}}, invalid: true},
		{name: "missing file", items: []MediaInput{{FileID: available.ID}, {FileID: missingFile.ID}}, invalid: true},
		{name: "deleted file", items: []MediaInput{{FileID: deletedFile.ID}}, invalid: true},
		{name: "case and accent insensitive conflict", items: []MediaInput{{FileID: available.ID}, {FileID: usedFile.ID}}, invalid: true},
		{name: "trailing space under NO PAD collation", items: []MediaInput{{FileID: spaceFile.ID}}},
		{name: "empty URL conflicts", items: []MediaInput{{FileID: emptyURL.ID}}, invalid: true},
		{name: "NULL URL never equals empty", items: []MediaInput{{FileID: nullURL.ID}}},
		{name: "NULL URL does not hide conflict", items: []MediaInput{{FileID: nullURL.ID}, {FileID: emptyURL.ID}}, invalid: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := svc.validateGrowthMediaInput(context.Background(), tx, logID, []domain.GrowthMedia{ownMedia}, tc.items)
			if tc.invalid {
				require.ErrorIs(t, err, ErrTeacherInvalidParams)
				return
			}
			require.NoError(t, err)
		})
	}
}

// 关联到 domain 的编译期锚点：MediaInput 的字段语义与 domain.GrowthMedia.RefDesc 对应
// （引用层描述 L2），防止后续重构时字段拆散而测试静默失效。
var _ = domain.GrowthMedia{RefDesc: ""}
