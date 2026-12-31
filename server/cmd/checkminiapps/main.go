// Command checkminiapps checks the API deployment profile and local mounts.
// Staging deployments can also verify the API's database account.
// Use a separate executable so older images cannot ignore an unknown flag and
// start a second API (and its background workers) in place of a preflight.
package main

import (
	"context"
	"database/sql"
	"fmt"
	"io"
	"os"
	"regexp"
	"strings"
	"time"

	"github.com/go-sql-driver/mysql"

	"kindergarten-server/internal/config"
)

func main() {
	path := os.Getenv("CONFIG_PATH")
	if path != config.ContainerConfig ||
		!preflight(path, os.Getenv(config.MiniappProfileEnv), os.Args[1:], openDatabase) {
		fmt.Fprintln(os.Stderr, "miniapp deployment preflight failed")
		os.Exit(1)
	}
}

func preflight(path, profile string, args []string, openDB func(*mysql.Config) (*sql.DB, error)) bool {
	verifyDatabase := len(args) == 2 && args[0] == "staging" && args[1] == "--verify-database"
	if len(args) != 1 && !verifyDatabase {
		return false
	}
	switch args[0] {
	case "prod":
		if profile != "production" {
			return false
		}
	case "staging":
		if profile != "shared-staging" && profile != "staging" {
			return false
		}
	default:
		return false
	}
	if verifyDatabase && os.Getenv("MYSQL_DSN") != "" {
		return false
	}
	cfg, err := config.LoadForAPI(path, profile)
	if err != nil {
		return false
	}
	return !verifyDatabase || verifyStagingDatabase(cfg.MySQL.DSN, openDB)
}

const databaseCheckTimeout = 5 * time.Second

var mysqlIdentifiers = regexp.MustCompile(`^[a-zA-Z0-9_]+(?:,[a-zA-Z0-9_]+)*$`)

func openDatabase(cfg *mysql.Config) (*sql.DB, error) {
	connector, err := mysql.NewConnector(cfg)
	if err != nil {
		return nil, err
	}
	return sql.OpenDB(connector), nil
}

// A close error must not turn an incomplete database probe into a release approval.
func finishCheck(resource io.Closer, allowed *bool) {
	if err := resource.Close(); err != nil {
		*allowed = false
	}
}

func verifyStagingDatabase(dsn string, openDB func(*mysql.Config) (*sql.DB, error)) (allowed bool) {
	if !safeDatabaseOptions(dsn) {
		return false
	}
	cfg, err := mysql.ParseDSN(dsn)
	if err != nil || cfg.User != "kg_app" || cfg.Passwd == "" ||
		cfg.Net != "tcp" || cfg.Addr != "mysql:3306" || cfg.DBName != "kindergarten" ||
		cfg.MultiStatements || cfg.AllowAllFiles || len(cfg.Params) != 0 {
		return false
	}
	// Keep driver diagnostics off stderr. They may include server-supplied text.
	cfg.Logger = &mysql.NopLogger{}
	cfg.Timeout = databaseCheckTimeout
	cfg.ReadTimeout = databaseCheckTimeout
	cfg.WriteTimeout = databaseCheckTimeout
	db, err := openDB(cfg)
	if err != nil {
		return false
	}
	defer finishCheck(db, &allowed)

	ctx, cancel := context.WithTimeout(context.Background(), databaseCheckTimeout)
	defer cancel()
	conn, err := db.Conn(ctx)
	if err != nil {
		return false
	}
	defer finishCheck(conn, &allowed)

	var account, database, role string
	err = conn.QueryRowContext(ctx, "SELECT CURRENT_USER(), DATABASE(), CURRENT_ROLE()").Scan(&account, &database, &role)
	if err != nil || account != "kg_app@%" || database != "kindergarten" || role != "NONE" {
		return false
	}
	return hasStagingAppGrants(ctx, conn)
}

func safeDatabaseOptions(dsn string) bool {
	// The driver looks for the query after the final slash and splits on '&'.
	separator := strings.LastIndexByte(dsn, '/')
	if separator < 0 {
		return false
	}
	_, query, _ := strings.Cut(dsn[separator+1:], "?")
	for option := range strings.SplitSeq(query, "&") {
		key, value, found := strings.Cut(option, "=")
		if !found {
			continue
		}
		switch key {
		case "strict": // This driver version panics on the removed option.
			return false
		case "charset", "collation":
			// The driver interpolates these into SET NAMES during connection setup.
			if value != "" && !mysqlIdentifiers.MatchString(value) {
				return false
			}
		}
	}
	return true
}

func hasStagingAppGrants(ctx context.Context, conn *sql.Conn) (allowed bool) {
	rows, err := conn.QueryContext(ctx, "SHOW GRANTS")
	if err != nil {
		return false
	}
	defer finishCheck(rows, &allowed)
	// Match the canonical MySQL 8.0 output used by staging-app-db.sh.
	for _, expected := range [...]string{
		"GRANT USAGE ON *.* TO `kg_app`@`%`",
		"GRANT SELECT, INSERT, UPDATE, DELETE ON `kindergarten`.* TO `kg_app`@`%`",
	} {
		var grant string
		if !rows.Next() || rows.Scan(&grant) != nil || grant != expected {
			return false
		}
	}
	return !rows.Next() && rows.Err() == nil
}
