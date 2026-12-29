package authharness_test

import (
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/service"
)

func TestDedicatedScheduledNoticeUnavailableHTTP(t *testing.T) {
	lab := newBusinessLab(t)
	a, b := lab.bindPair(uniqueOpenID("notice-http"))
	for _, g := range []*businessGarden{a, b} {
		g.scheduledClass(g.teacher, g.child, g.parentID)
		stable := lab.unchanged(t,
			businessRows{"notices", "kindergarten_id=?", g.kg.ID},
			businessRows{"content_audits", "kindergarten_id=?", g.kg.ID},
			businessRows{"miniapp_notice_dispatches", "kindergarten_id=?", g.kg.ID},
		)
		g.write("compat-"+g.pair.Teacher.BuildSHA256+"-"+g.pair.Parent.BuildSHA256, struct{}{})
		req := service.TeacherNoticeInput{
			Title: "synthetic", Content: "synthetic", ClassIDs: []uint64{g.child.ClassID},
			ScheduleEnabled: true, ScheduledAt: time.Now().Add(time.Hour).Format(time.RFC3339),
		}
		resp := g.h.PostJSONWithToken(t, "/api/v1/teacher/notices", g.teacher.Token, req)
		stable()
		expectBusiness(t, resp, 503, nil)
		require.Equal(t, 50300, resp.EnvelopeCode(t))
		for _, private := range []string{"compat-", g.pair.Teacher.BuildSHA256, g.pair.Parent.BuildSHA256, g.directory} {
			require.False(t, strings.Contains(string(resp.Body), private))
		}
	}
}
