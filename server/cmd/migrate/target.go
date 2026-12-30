package main

import (
	"errors"
	"fmt"
	"net"
	"path"
	"strings"

	mysqldrv "github.com/go-sql-driver/mysql"
	"gopkg.in/ini.v1"

	"kindergarten-server/internal/config"
)

type databaseTarget struct {
	network  string
	address  string
	database string
}

func verifyMigrationTarget(configPath, migrationDSN string) error {
	if migrationDSN == "" {
		return errors.New("MYSQL_DSN is required to verify the migration target")
	}

	// Use the API's file mapping without applying this process's MYSQL_DSN override.
	file, err := ini.Load(configPath)
	if err != nil {
		return errors.New("cannot read the API configuration for migration target verification")
	}
	var cfg config.Config
	if err := file.MapTo(&cfg); err != nil {
		return errors.New("cannot parse the API configuration for migration target verification")
	}
	api, err := parseDatabaseTarget(cfg.MySQL.DSN)
	if err != nil {
		return fmt.Errorf("API [mysql] dsn: %w", err)
	}
	migration, err := parseDatabaseTarget(migrationDSN)
	if err != nil {
		return fmt.Errorf("migration MYSQL_DSN: %w", err)
	}
	if api != migration {
		return errors.New("migration target does not match the API database target")
	}
	return nil
}

func parseDatabaseTarget(dsn string) (databaseTarget, error) {
	cfg, err := mysqldrv.ParseDSN(dsn)
	if err != nil {
		return databaseTarget{}, errors.New("invalid MySQL DSN")
	}
	if strings.TrimSpace(cfg.DBName) == "" || !hasExplicitEndpoint(dsn, cfg.Net) {
		return databaseTarget{}, errors.New("an explicit network, endpoint and database name are required")
	}
	return databaseTarget{cfg.Net, cfg.Addr, cfg.DBName}, nil
}

// The MySQL driver fills in omitted endpoints. Inspect the network/address part
// of the original DSN so driver defaults cannot pass target verification.
func hasExplicitEndpoint(dsn, network string) bool {
	end := strings.LastIndexByte(dsn, '/')
	if end < 0 {
		return false
	}
	authority := dsn[:end]
	authority = authority[strings.LastIndexByte(authority, '@')+1:]
	address, hasNetwork := strings.CutPrefix(authority, network+"(")
	address, hasClose := strings.CutSuffix(address, ")")
	if !hasNetwork || !hasClose {
		return false
	}
	switch network {
	case "tcp", "tcp4", "tcp6":
		host, port, err := net.SplitHostPort(address)
		return err == nil && host != "" && port != ""
	case "unix":
		return path.IsAbs(address)
	default:
		return false
	}
}
