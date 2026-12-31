package main

import (
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/go-sql-driver/mysql"
)

func TestPreflightMatchesScriptTargetAndMountedProfile(t *testing.T) {
	mounts := validMiniappMounts(t)
	prod := "[wechat]\ncode_env_version=release\n[clients]\nenvironment=production\n" + mounts
	staging := "[wechat]\ncode_env_version=trial\n[clients]\nenvironment=staging\n" + mounts
	shared := "[wechat]\nteacher_app_id=dummy-teacher\nparent_app_id=dummy-parent\n"
	for _, tc := range []struct {
		name, target, profile, content string
		allow                          bool
	}{
		{"production", "prod", "production", prod, true},
		{"trial", "staging", "staging", staging, true},
		{"legacy staging", "staging", "shared-staging", shared, true},
		{"missing compose profile", "prod", "", prod, false},
		{"missing client configuration", "prod", "production", "", false},
		{"shared compose on production host", "prod", "shared-staging", shared, false},
		{"dedicated staging on production host", "prod", "staging", staging, false},
		{"production compose on staging host", "staging", "production", prod, false},
		{"missing staging override", "staging", "shared-staging", staging, false},
		{"stale staging ini", "staging", "staging", shared, false},
		{"unknown target", "other", "production", prod, false},
		{"invalid config", "prod", "production", "dummy-secret", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			path := writeAppConfig(t, tc.content)
			if preflight(path, tc.profile, []string{tc.target}, unexpectedDatabaseOpen(t)) != tc.allow {
				t.Fatal("wrong target or configuration decision")
			}
		})
	}
}

const (
	stagingAppDSN = "kg_app:dummy-pass@tcp(mysql:3306)/kindergarten?charset=utf8mb4&parseTime=True&loc=Asia%2FShanghai"
	usageGrant    = "GRANT USAGE ON *.* TO `kg_app`@`%`"
	dmlGrant      = "GRANT SELECT, INSERT, UPDATE, DELETE ON `kindergarten`.* TO `kg_app`@`%`"
	sessionQuery  = "SELECT CURRENT_USER(), DATABASE(), CURRENT_ROLE()"
)

func TestDatabasePreflightAcceptsStagingApplicationAccount(t *testing.T) {
	t.Setenv("MYSQL_DSN", "")
	for _, tc := range []struct {
		profile, dsn, extraConfig string
	}{
		{"shared-staging", stagingAppDSN, ""},
		{"staging", strings.Replace(stagingAppDSN, "mysql:3306", "mysql", 1),
			"[wechat]\ncode_env_version=trial\n[clients]\nenvironment=staging\n" + validMiniappMounts(t)},
	} {
		t.Run(tc.profile, func(t *testing.T) {
			path := writeAppConfig(t, "[mysql]\ndsn="+tc.dsn+"\n"+tc.extraConfig)
			db, mock := newMockDatabase(t)
			mock.ExpectQuery(sessionQuery).WillReturnRows(sessionRow("kg_app@%", "kindergarten", "NONE"))
			mock.ExpectQuery("SHOW GRANTS").WillReturnRows(grantRows(usageGrant, dmlGrant))
			mock.ExpectClose()

			if !preflight(path, tc.profile, []string{"staging", "--verify-database"}, func(cfg *mysql.Config) (*sql.DB, error) {
				if cfg.User != "kg_app" || cfg.Passwd != "dummy-pass" || cfg.Net != "tcp" || cfg.Addr != "mysql:3306" || cfg.DBName != "kindergarten" {
					t.Fatal("preflight did not use the staging application configuration")
				}
				return db, nil
			}) {
				t.Fatal("expected the application database to pass preflight")
			}
		})
	}
}

func TestDatabasePreflightRejectsInvalidInvocationBeforeOpening(t *testing.T) {
	t.Setenv("MYSQL_DSN", "")
	path := writeAppConfig(t, "[mysql]\ndsn="+stagingAppDSN+"\n")
	for _, tc := range []struct {
		name, profile string
		args          []string
	}{
		{"missing target", "shared-staging", nil},
		{"production extension", "production", []string{"prod", "--verify-database"}},
		{"reversed arguments", "shared-staging", []string{"--verify-database", "staging"}},
		{"unknown extension", "shared-staging", []string{"staging", "--unknown"}},
		{"extra argument", "shared-staging", []string{"staging", "--verify-database", "extra"}},
		{"production profile", "production", []string{"staging", "--verify-database"}},
		{"dedicated staging without mounts", "staging", []string{"staging", "--verify-database"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if preflight(path, tc.profile, tc.args, unexpectedDatabaseOpen(t)) {
				t.Fatal("invalid invocation passed preflight")
			}
		})
	}
}

func TestDatabasePreflightRejectsEnvironmentOverride(t *testing.T) {
	t.Setenv("MYSQL_DSN", stagingAppDSN)
	path := writeAppConfig(t, "[mysql]\ndsn="+stagingAppDSN+"\n")
	if preflight(path, "shared-staging", []string{"staging", "--verify-database"}, unexpectedDatabaseOpen(t)) {
		t.Fatal("database preflight accepted MYSQL_DSN override")
	}
	if !preflight(path, "shared-staging", []string{"staging"}, unexpectedDatabaseOpen(t)) {
		t.Fatal("offline preflight must retain existing behavior")
	}
}

func TestDatabasePreflightRejectsUnexpectedDSNBeforeOpening(t *testing.T) {
	t.Setenv("MYSQL_DSN", "")
	for _, tc := range []struct{ name, dsn string }{
		{"missing DSN", ""},
		{"invalid DSN", "synthetic-malformed-dsn"},
		{"migration account", "kg_migrate:dummy-pass@tcp(mysql:3306)/kindergarten"},
		{"empty password", "kg_app@tcp(mysql:3306)/kindergarten"},
		{"other host", "kg_app:dummy-pass@tcp(other:3306)/kindergarten"},
		{"other port", "kg_app:dummy-pass@tcp(mysql:3307)/kindergarten"},
		{"socket", "kg_app:dummy-pass@unix(/mysql.sock)/kindergarten"},
		{"other database", "kg_app:dummy-pass@tcp(mysql:3306)/other"},
		{"raw session settings", stagingAppDSN + "&time_zone=%27%2B08%3A00%27"},
		{"multiple statements", stagingAppDSN + "&multiStatements=true"},
		{"nonstandard charset", "kg_app:dummy-pass@tcp(mysql:3306)/kindergarten?charset=utf8mb4%20unexpected"},
		{"nonstandard collation", stagingAppDSN + "&collation=utf8mb4_unicode_ci%20unexpected"},
		{"local file import", stagingAppDSN + "&allowAllFiles=true"},
		{"removed strict option", stagingAppDSN + "&strict=true"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			path := writeAppConfig(t, "[mysql]\ndsn="+tc.dsn+"\n")
			if preflight(path, "shared-staging", []string{"staging", "--verify-database"}, unexpectedDatabaseOpen(t)) {
				t.Fatal("unexpected connection configuration passed preflight")
			}
		})
	}
}

func TestDatabasePreflightRejectsUnexpectedSession(t *testing.T) {
	t.Setenv("MYSQL_DSN", "")
	path := writeAppConfig(t, "[mysql]\ndsn="+stagingAppDSN+"\n")
	for _, tc := range []struct {
		name string
		rows *sqlmock.Rows
	}{
		{"different account host", sessionRow("kg_app@localhost", "kindergarten", "NONE")},
		{"different authenticated account", sessionRow("kg_migrate@%", "kindergarten", "NONE")},
		{"different selected database", sessionRow("kg_app@%", "other", "NONE")},
		{"active role", sessionRow("kg_app@%", "kindergarten", "`extra_role`@`%`")},
		{"no selected database", sessionRow("kg_app@%", nil, "NONE")},
		{"session read error", nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db, mock := newMockDatabase(t)
			query := mock.ExpectQuery(sessionQuery)
			if tc.rows == nil {
				query.WillReturnError(errors.New("synthetic server diagnostic"))
			} else {
				query.WillReturnRows(tc.rows)
			}
			mock.ExpectClose()
			if preflight(path, "shared-staging", []string{"staging", "--verify-database"}, func(*mysql.Config) (*sql.DB, error) {
				return db, nil
			}) {
				t.Fatal("unexpected database session passed preflight")
			}
		})
	}
}

func TestDatabasePreflightFailsOnCloseError(t *testing.T) {
	t.Setenv("MYSQL_DSN", "")
	path := writeAppConfig(t, "[mysql]\ndsn="+stagingAppDSN+"\n")
	db, mock := newMockDatabase(t)
	mock.ExpectQuery(sessionQuery).WillReturnRows(sessionRow("kg_app@%", "kindergarten", "NONE")).RowsWillBeClosed()
	mock.ExpectQuery("SHOW GRANTS").WillReturnRows(grantRows(usageGrant, dmlGrant)).RowsWillBeClosed()
	mock.ExpectClose().WillReturnError(errors.New("synthetic close error"))
	if preflight(path, "shared-staging", []string{"staging", "--verify-database"}, func(*mysql.Config) (*sql.DB, error) {
		return db, nil
	}) {
		t.Fatal("database preflight passed despite a failed database close")
	}
}

func TestDatabasePreflightRejectsConnectionFailure(t *testing.T) {
	t.Setenv("MYSQL_DSN", "")
	path := writeAppConfig(t, "[mysql]\ndsn="+stagingAppDSN+"\n")
	if preflight(path, "shared-staging", []string{"staging", "--verify-database"}, func(*mysql.Config) (*sql.DB, error) {
		return nil, errors.New("synthetic connection diagnostic")
	}) {
		t.Fatal("database preflight passed without an application connection")
	}
}

func TestDatabasePreflightRejectsUnexpectedGrants(t *testing.T) {
	t.Setenv("MYSQL_DSN", "")
	path := writeAppConfig(t, "[mysql]\ndsn="+stagingAppDSN+"\n")
	for _, tc := range []struct {
		name string
		rows *sqlmock.Rows
	}{
		{"missing database grant", grantRows(usageGrant)},
		{"narrower database grant", grantRows(usageGrant, "GRANT SELECT ON `kindergarten`.* TO `kg_app`@`%`")},
		{"legacy database full access", grantRows(usageGrant, "GRANT ALL PRIVILEGES ON `kindergarten`.* TO `kg_app`@`%`")},
		{"global grant", grantRows("GRANT SELECT ON *.* TO `kg_app`@`%`", dmlGrant)},
		{"grant option", grantRows(usageGrant, dmlGrant+" WITH GRANT OPTION")},
		{"additional schema grant", grantRows(usageGrant, dmlGrant, "GRANT SELECT ON `another_schema`.* TO `kg_app`@`%`")},
		{"inactive assigned role", grantRows(usageGrant, dmlGrant, "GRANT `extra_role`@`%` TO `kg_app`@`%`")},
		{"grant stream error", grantRows(usageGrant, dmlGrant, usageGrant).RowError(2, errors.New("synthetic row read error"))},
		{"grant query error", nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db, mock := newMockDatabase(t)
			mock.ExpectQuery(sessionQuery).WillReturnRows(sessionRow("kg_app@%", "kindergarten", "NONE"))
			query := mock.ExpectQuery("SHOW GRANTS")
			if tc.rows == nil {
				query.WillReturnError(errors.New("synthetic server diagnostic"))
			} else {
				query.WillReturnRows(tc.rows)
			}
			mock.ExpectClose()
			if preflight(path, "shared-staging", []string{"staging", "--verify-database"}, func(*mysql.Config) (*sql.DB, error) {
				return db, nil
			}) {
				t.Fatal("unexpected database grants passed preflight")
			}
		})
	}
}

func sessionRow(account string, db any, role string) *sqlmock.Rows {
	return sqlmock.NewRows([]string{"account", "db", "role"}).AddRow(account, db, role)
}

func grantRows(grants ...string) *sqlmock.Rows {
	rows := sqlmock.NewRows([]string{"Grants"})
	for _, grant := range grants {
		rows.AddRow(grant)
	}
	return rows
}

func newMockDatabase(t *testing.T) (*sql.DB, sqlmock.Sqlmock) {
	t.Helper()
	db, mock, err := sqlmock.New(sqlmock.QueryMatcherOption(sqlmock.QueryMatcherEqual))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := mock.ExpectationsWereMet(); err != nil {
			t.Error(err)
		}
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	return db, mock
}

func unexpectedDatabaseOpen(t *testing.T) func(*mysql.Config) (*sql.DB, error) {
	t.Helper()
	return func(*mysql.Config) (*sql.DB, error) {
		t.Fatal("preflight must reject these arguments or keep the database offline")
		return nil, nil
	}
}

func writeAppConfig(t *testing.T, content string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "app.ini")
	if err := os.WriteFile(path, []byte(content), 0600); err != nil {
		t.Fatal(err)
	}
	return path
}

func validMiniappMounts(t *testing.T) string {
	t.Helper()
	for _, key := range []string{"WECHAT_APP_ID", "WECHAT_SECRET", "WECHAT_TEACHER_APP_ID", "WECHAT_TEACHER_SECRET", "WECHAT_PARENT_APP_ID", "WECHAT_PARENT_SECRET"} {
		t.Setenv(key, "")
	}
	keys, records := t.TempDir(), t.TempDir()
	for _, dir := range []string{keys, records} {
		if err := os.Chmod(dir, 0700); err != nil {
			t.Fatal(err)
		}
	}
	return "dedicated_directory = `" + filepath.ToSlash(keys) + "`\nrelease_directory = `" + filepath.ToSlash(records) + "`\n"
}
