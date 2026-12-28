package service

import (
	"context"
	"database/sql"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/google/uuid"
	"github.com/pressly/goose/v3"
	"github.com/pressly/goose/v3/database"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/testutil/testdb"
	"kindergarten-server/migrations"
)

// Use disposable tables and a private goose ledger, including for the
// legacy file owner. Never change the package's live schema or history.
type mediaRetry struct {
	db                    *sql.DB
	provider              *goose.Provider
	table, proc, versions string
}

func newMediaRetry(t *testing.T, name, original, procedure string) mediaRetry {
	t.Helper()
	info := testdb.OpenInfo(t)
	if !info.FromEnv {
		t.Skip("requires isolated KDG_TEST_MYSQL_DSN")
	}
	db, err := info.DB.DB()
	require.NoError(t, err)
	source, err := migrations.FS.ReadFile(name)
	require.NoError(t, err)
	suffix := strings.ReplaceAll(uuid.NewString(), "-", "")[:12]
	m := mediaRetry{db: db, table: "media_test_" + suffix, proc: "media_check_" + suffix, versions: "media_versions_" + suffix}
	t.Cleanup(func() {
		m.exec(t, "DROP PROCEDURE IF EXISTS "+m.proc)
		m.exec(t, "DROP TABLE IF EXISTS "+m.versions)
		m.exec(t, "DROP TABLE IF EXISTS "+m.table)
		m.exec(t, "DROP TABLE IF EXISTS "+m.table+"_owner")
	})
	store, err := database.NewStore(database.DialectMySQL, m.versions)
	require.NoError(t, err)
	aliases := strings.NewReplacer(procedure, m.proc, "'"+original+"'", "'"+m.table+"'",
		"ALTER TABLE "+original, "ALTER TABLE "+m.table, "CREATE TABLE IF NOT EXISTS "+original, "CREATE TABLE IF NOT EXISTS "+m.table,
		"'users'", "'"+m.table+"_owner'")
	script := fstest.MapFS{name: &fstest.MapFile{Data: []byte(aliases.Replace(string(source)))}}
	m.provider, err = goose.NewProvider("", db, script, goose.WithStore(store), goose.WithDisableGlobalRegistry(true))
	require.NoError(t, err)
	return m
}

func (m mediaRetry) exec(t *testing.T, q string, args ...any) {
	t.Helper()
	_, err := m.db.Exec(q, args...)
	require.NoError(t, err)
}

func (m mediaRetry) count(t *testing.T, q string, expected int) {
	t.Helper()
	var n int
	require.NoError(t, m.db.QueryRow(q).Scan(&n))
	require.Equal(t, expected, n)
}

func (m mediaRetry) reject(t *testing.T, message string) {
	t.Helper()
	_, err := m.provider.Up(context.Background())
	require.ErrorContains(t, err, message)
	version, err := m.provider.GetDBVersion(context.Background())
	require.NoError(t, err)
	require.Zero(t, version)
}

func (m mediaRetry) apply(t *testing.T, version int64) {
	t.Helper()
	applied, err := m.provider.Up(context.Background())
	require.NoError(t, err)
	require.Len(t, applied, 1)
	current, err := m.provider.GetDBVersion(context.Background())
	require.NoError(t, err)
	require.Equal(t, version, current)
}

type mediaConflict struct{ name, conflict, repair string }

func (m mediaRetry) retry(t *testing.T, version int64, message string, history func(*testing.T), cases []mediaConflict) {
	t.Helper()
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			// Simulate DDL committed without its version marker.
			m.exec(t, "DELETE FROM "+m.versions+" WHERE version_id=?", version)
			m.exec(t, tc.conflict)
			t.Cleanup(func() {
				m.exec(t, tc.repair)
				// Each repaired table must be independently resumable through goose.
				if !t.Failed() {
					m.apply(t, version)
					history(t)
				}
			})
			m.reject(t, message)
			history(t)
		})
	}
	applied, err := m.provider.Up(context.Background())
	require.NoError(t, err)
	require.Empty(t, applied)
	history(t)
}

func (m mediaRetry) createOwners(t *testing.T) string {
	t.Helper()
	owner := m.table + "_owner"
	m.exec(t, "CREATE TABLE "+owner+" (id BIGINT UNSIGNED PRIMARY KEY) ENGINE=InnoDB")
	m.exec(t, "INSERT INTO "+owner+" VALUES(1),(2)")
	return owner
}

func newFileRetry(t *testing.T) mediaRetry {
	t.Helper()
	m := newMediaRetry(t, "00031_file_provenance.sql", "files", "kg_add_file_provenance")
	owner, fk := m.createOwners(t), m.table+"_user"
	m.exec(t, "CREATE TABLE "+m.table+" (id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT, user_id BIGINT UNSIGNED NOT NULL, "+
		"file_url VARCHAR(512), thumb_url VARCHAR(512), file_type VARCHAR(32), biz_type VARCHAR(32) NOT NULL, "+
		"deleted_at DATETIME(3), preserved_role INT, "+
		"CONSTRAINT "+fk+" FOREIGN KEY(user_id) REFERENCES "+owner+"(id) ON DELETE RESTRICT ON UPDATE RESTRICT"+
		") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci")
	m.exec(t, "INSERT INTO "+m.table+" (id,user_id,file_url,biz_type,preserved_role) "+
		"VALUES (1,1,'legacy','avatar',7),(2,1,'legacy','avatar',7)")
	return m
}

func TestDedicatedMediaProvenanceMigrationRetry(t *testing.T) {
	const mismatch = "File provenance shape mismatch"
	for _, conflict := range []struct{ name, ddl string }{
		{"trigger_before_expansion", "CREATE TRIGGER %s_rewrite BEFORE INSERT ON %s FOR EACH ROW SET NEW.user_id=2"},
		{"missing_owner_fk", "ALTER TABLE %s DROP FOREIGN KEY %s_user"},
		{"owner_default", "ALTER TABLE %s ALTER user_id SET DEFAULT 1"},
		{"purpose_default", "ALTER TABLE %s ALTER biz_type SET DEFAULT 'avatar'"},
		{"deleted_default", "ALTER TABLE %s ALTER deleted_at SET DEFAULT '2026-01-01 00:00:00.000'"},
		{"thumbnail_default", "ALTER TABLE %s ALTER thumb_url SET DEFAULT 'rewritten'"},
		{"file_type_default", "ALTER TABLE %s ALTER file_type SET DEFAULT 'image'"},
		{"index_without_columns", "ALTER TABLE %s ADD INDEX idx_files_media_source(file_url)"},
	} {
		t.Run(conflict.name, func(t *testing.T) {
			m := newFileRetry(t)
			m.exec(t, strings.ReplaceAll(conflict.ddl, "%s", m.table))
			m.reject(t, mismatch)
			m.count(t, "SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='"+m.table+"'", 8)
			m.count(t, "SELECT COUNT(*) FROM "+m.table+" WHERE user_id=1 AND file_url='legacy' AND preserved_role=7", 2)
		})
	}
	m := newFileRetry(t)
	owner, fk := m.table+"_owner", m.table+"_user"
	reference := " FOREIGN KEY(user_id) REFERENCES " + owner + "(id) ON DELETE RESTRICT ON UPDATE "
	trigger := m.table + "_rewrite"
	alter := "ALTER TABLE " + m.table + " "
	m.apply(t, 31)
	m.exec(t, "INSERT INTO "+m.table+" (id,user_id,file_url,biz_type,kindergarten_id,source_role,source_identity_id,source_contact_id,source_member_version) "+
		"VALUES(3,1,'current','avatar',4,'parent',5,2,7)")
	history := func(t *testing.T) {
		t.Helper()
		m.count(t, "SELECT COUNT(*) FROM "+m.table, 3)
		m.count(t, "SELECT COUNT(*) FROM "+m.table+" WHERE id IN (1,2) AND user_id=1 AND file_url='legacy' AND preserved_role=7 AND kindergarten_id IS NULL "+
			"AND source_role IS NULL AND source_identity_id IS NULL AND source_contact_id IS NULL AND source_member_version IS NULL", 2)
		m.count(t, "SELECT COUNT(*) FROM "+m.table+" WHERE id=3 AND user_id=1 AND file_url='current' AND kindergarten_id=4 AND source_role='parent' "+
			"AND source_identity_id=5 AND source_contact_id=2 AND source_member_version=7", 1)
	}
	reindex := alter + "DROP INDEX idx_files_media_source, ADD INDEX idx_files_media_source"
	m.retry(t, 31, mismatch, history, []mediaConflict{
		{"rewrite_source", "CREATE TRIGGER " + trigger + " BEFORE UPDATE ON " + m.table + " FOR EACH ROW SET NEW.source_contact_id=1", "DROP TRIGGER " + trigger},
		{"role_default", alter + "ALTER source_role SET DEFAULT 'parent'", alter + "ALTER source_role DROP DEFAULT"},
		{"file_url_default", alter + "ALTER file_url SET DEFAULT 'current'", alter + "ALTER file_url DROP DEFAULT"},
		{"prefix_index", reindex + "(file_url(10))", reindex + "(file_url)"},
		{"descending_index", reindex + "(file_url DESC)", reindex + "(file_url)"},
		{"unique_source", alter + "ADD UNIQUE KEY bad_source(source_contact_id)", alter + "DROP INDEX bad_source"},
		{"expression_index", alter + "ADD INDEX bad_expression((source_contact_id+1))", alter + "DROP INDEX bad_expression"},
		{"check", alter + "ADD CONSTRAINT " + m.table + "_limit CHECK (source_role='parent')", alter + "DROP CHECK " + m.table + "_limit"},
		{"source_fk", alter + "ADD CONSTRAINT " + m.table + "_source FOREIGN KEY(source_contact_id) REFERENCES " + owner + "(id)", alter + "DROP FOREIGN KEY " + m.table + "_source"},
		{"owner_cascade", alter + "DROP FOREIGN KEY " + fk + ", ADD CONSTRAINT " + fk + "_bad" + reference + "CASCADE",
			alter + "DROP FOREIGN KEY " + fk + "_bad, ADD CONSTRAINT " + fk + reference + "RESTRICT"},
	})
	m.count(t, "SELECT COUNT(*) FROM information_schema.referential_constraints WHERE constraint_schema=DATABASE() AND table_name='"+m.table+"' "+
		"AND constraint_name='"+fk+"' AND update_rule='RESTRICT' AND delete_rule='RESTRICT'", 1)
}

func TestDedicatedMediaProfileMigrationRetry(t *testing.T) {
	m := newMediaRetry(t, "00032_dedicated_user_profiles.sql", "dedicated_user_profiles", "kg_check_dedicated_profiles")
	m.apply(t, 32)
	// The same global user has two distinct assignments. A retry must not
	// merge them, rewrite avatar ownership or delete the older version.
	insert := "INSERT INTO " + m.table + " VALUES "
	m.exec(t, insert+"(1,2,'parent',3,4,5,'first',1,'a'),(6,2,'parent',7,8,9,'second',0,'b')")
	history := func(t *testing.T) {
		t.Helper()
		m.count(t, "SELECT COUNT(*) FROM "+m.table, 2)
		m.count(t, "SELECT COUNT(*) FROM "+m.table+" WHERE user_id=2 AND source_role='parent' AND "+
			"((kindergarten_id=1 AND identity_id=3 AND contact_id=4 AND member_version=5 AND nickname='first' AND gender=1 AND avatar='a') "+
			"OR (kindergarten_id=6 AND identity_id=7 AND contact_id=8 AND member_version=9 AND nickname='second' AND gender=0 AND avatar='b'))", 2)
	}
	const key = "kindergarten_id,user_id,source_role,identity_id,contact_id,member_version"
	alter := "ALTER TABLE " + m.table + " "
	rekey := alter + "DROP PRIMARY KEY, ADD PRIMARY KEY ("
	owner, trigger, fk := m.createOwners(t), m.table+"_rewrite", m.table+"_fk"
	m.retry(t, 32, "Dedicated profile shape mismatch", history, []mediaConflict{
		{"rewrite_owner", "CREATE TRIGGER " + trigger + " BEFORE INSERT ON " + m.table + " FOR EACH ROW SET NEW.kindergarten_id=1", "DROP TRIGGER " + trigger},
		{"rewrite_avatar", "CREATE TRIGGER " + trigger + " BEFORE UPDATE ON " + m.table + " FOR EACH ROW SET NEW.avatar='a'", "DROP TRIGGER " + trigger},
		{"assignment_default", alter + "ALTER contact_id SET DEFAULT 4", alter + "ALTER contact_id DROP DEFAULT"},
		{"avatar_default", alter + "ALTER avatar SET DEFAULT 'a'", alter + "ALTER avatar DROP DEFAULT"},
		{"role_collation", alter + "MODIFY source_role VARCHAR(16) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL",
			alter + "MODIFY source_role VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL"},
		{"table_collation", alter + "DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin", alter + "DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"},
		{"check", alter + "ADD CONSTRAINT " + m.table + "_limit CHECK (gender IN (0,1))", alter + "DROP CHECK " + m.table + "_limit"},
		{"foreign_key", alter + "ADD CONSTRAINT " + fk + " FOREIGN KEY (user_id) REFERENCES " + owner + "(id)", alter + "DROP FOREIGN KEY " + fk},
		{"expression_index", alter + "ADD INDEX bad_expression((identity_id+1))", alter + "DROP INDEX bad_expression"},
		{"descending_pk", rekey + key + " DESC)", rekey + key + ")"},
		{"hidden_prefix_tail", rekey + key + ",nickname(2))", rekey + key + ")"},
	})
	m.exec(t, insert+"(6,2,'parent',7,8,9,'new',0,'new') ON DUPLICATE KEY UPDATE nickname='new',avatar='new'")
	m.count(t, "SELECT COUNT(*) FROM "+m.table, 2)
	m.count(t, "SELECT COUNT(*) FROM "+m.table+" WHERE kindergarten_id=1 AND nickname='first' AND avatar='a'", 1)
	m.count(t, "SELECT COUNT(*) FROM "+m.table+" WHERE kindergarten_id=6 AND nickname='new' AND avatar='new'", 1)
}
