package service

import (
	"context"
	"fmt"
	"testing"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
)

// The album itself may be retained after graduation. Ordinary messages are
// delivered only in a currently usable child context in dedicated gardens.
func TestDedicatedAlbumMessage(t *testing.T) {
	for _, c := range []struct {
		name, channel string
		retireBoth    bool
		want          uint64
	}{
		{"enrolled sibling", domain.AppChannelDedicated, false, testTALStudentB},
		{"retained only", domain.AppChannelDedicated, true, 0},
		{"shared unchanged", domain.AppChannelShared, false, testTALStudentA},
	} {
		t.Run(c.name, func(t *testing.T) {
			f := newTALFixture(t)
			ctx := context.Background()
			data, err := f.svc.CreateAlbum(ctx, f.tcA, TeacherAlbumInput{
				Title: "相册消息上下文", Category: "daily", AlbumDate: talTodayString(),
				Participants: []uint64{testTALStudentA, testTALStudentB},
				Photos: []TeacherAlbumPhotoInput{
					{FileID: testTALFileA, StudentIDs: []uint64{testTALStudentA}},
					{FileID: testTALFileB, StudentIDs: []uint64{testTALStudentB}},
				},
			})
			require.NoError(t, err)
			id := data["id"].(uint64)
			require.NoError(t, f.db.Model(&domain.Kindergarten{}).Where("id = ?", testTALKG).Update("app_channel", c.channel).Error)
			graduate := []uint64{testTALStudentA}
			if c.retireBoth {
				graduate = append(graduate, testTALStudentB)
			}
			require.NoError(t, f.db.Model(&domain.Student{}).Where("id IN ?", graduate).Update("status", 2).Error)
			_, err = f.svc.PublishAlbum(ctx, f.tcA, id)
			require.NoError(t, err)
			msgs := talAlbumMessages(t, f, id)
			if c.want == 0 {
				require.Empty(t, msgs)
				return
			}
			require.Len(t, msgs, 1)
			require.Equal(t, uint64(testTALParentA), msgs[0].UserID)
			require.Equal(t, c.want, msgs[0].StudentID)
			require.Equal(t, fmt.Sprintf("/pages/album/detail?id=%d&student_id=%d", id, c.want), msgs[0].ActionPath)
		})
	}
}
