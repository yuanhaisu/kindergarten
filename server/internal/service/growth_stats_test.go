package service

import (
	"context"
	"testing"

	"github.com/stretchr/testify/require"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/testutil/testdb"
)

func TestGrowthStatsByClassPreservesScopeAndCounts(t *testing.T) {
	tx := testdb.Open(t).Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { require.NoError(t, tx.Rollback().Error) })
	exec := func(query string) {
		t.Helper()
		require.NoError(t, tx.Exec(query).Error)
	}
	exec(`INSERT INTO kindergartens (id,name,app_channel) VALUES
		(188593,'Growth statistics','shared'),(188594,'Neighbor garden','dedicated')`)
	exec(`INSERT INTO users (id,nickname,deleted_at) VALUES
		(1885931,'Deleted teacher','2027-01-01'),(1885932,'First head teacher',NULL),
		(1885933,'Second head teacher',NULL),(1885934,'Deleted assignment',NULL)`)
	exec(`INSERT INTO classes (id,kindergarten_id,name,deleted_at) VALUES
		(1885931,188593,'Zulu',NULL),(1885932,188593,'Alpha',NULL),
		(1885933,188593,'Multiple logs',NULL),(1885934,188593,'Empty class',NULL),
		(1885935,188593,'Deleted class','2027-01-01'),(1885941,188594,'Neighbor class',NULL)`)
	exec(`INSERT INTO class_teachers (id,class_id,user_id,title,deleted_at) VALUES
		(1885931,1885931,1885931,'head',NULL),(1885932,1885931,1885934,'head','2027-01-01'),
		(1885933,1885931,1885932,'head',NULL),(1885934,1885931,1885933,'head',NULL),
		(1885935,1885941,1885932,'head',NULL)`)
	exec(`INSERT INTO growth_daily_logs (id,kindergarten_id,class_id,creator_id,date,deleted_at) VALUES
		(18859301,188593,1885931,1885932,'2026-12-15',NULL),
		(18859302,188593,1885932,1885932,'2026-12-15',NULL),
		(18859303,188593,1885933,1885932,'2026-12-15',NULL),
		(18859304,188593,1885933,1885932,'2026-12-16',NULL),
		(18859305,188593,1885933,1885932,'2026-12-16','2027-01-01'),
		(18859306,188593,1885933,1885932,'2026-11-29',NULL),
		(18859307,188593,1885933,1885932,'2027-01-02',NULL),
		(18859308,188593,1885935,1885932,'2026-12-16',NULL),
		(18859309,188594,1885934,1885932,'2026-12-16',NULL),
		(18859310,188594,1885941,1885932,'2026-12-16',NULL)`)
	exec(`INSERT INTO growth_media (kindergarten_id,class_id,log_id,uploader_id,file_url,file_type,deleted_at) VALUES
		(188593,1885933,18859303,1885932,'synthetic/1','image',NULL),
		(188593,1885933,18859303,1885932,'synthetic/2','image',NULL),
		(188593,1885933,18859303,1885932,'synthetic/deleted','image','2027-01-01'),
		(188593,1885933,18859305,1885932,'synthetic/deleted-log','image',NULL),
		(188593,1885933,18859306,1885932,'synthetic/out-of-range','image',NULL),
		(188594,1885941,18859310,1885932,'synthetic/neighbor','image',NULL),
		(188593,1885934,NULL,1885932,'synthetic/unlinked','image',NULL)`)

	ctx := context.Background()
	svc := NewGrowthService(repository.NewGrowthRepo(tx), nil)
	report, err := svc.GetGrowthStats(ctx, 188593, "2026-12-01", "2026-12-31")
	require.NoError(t, err)
	require.Equal(t, []map[string]interface{}{
		{"class_name": "Multiple logs", "teacher": "", "logs": int64(2), "media": int64(2)},
		{"class_name": "Zulu", "teacher": "First head teacher", "logs": int64(1), "media": int64(0)},
		{"class_name": "Alpha", "teacher": "", "logs": int64(1), "media": int64(0)},
		{"class_name": "Empty class", "teacher": "", "logs": int64(0), "media": int64(0)},
	}, report["by_class"])

	neighbor, err := svc.GetGrowthStats(ctx, 188594, "2026-12-01", "2026-12-31")
	require.NoError(t, err)
	require.Equal(t, []map[string]interface{}{
		{"class_name": "Neighbor class", "teacher": "", "logs": int64(1), "media": int64(1)},
	}, neighbor["by_class"])

	missing, err := svc.GetGrowthStats(ctx, 188595, "2026-12-01", "2026-12-31")
	require.NoError(t, err)
	require.Equal(t, []map[string]interface{}{}, missing["by_class"])
}
