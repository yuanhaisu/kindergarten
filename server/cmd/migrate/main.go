package main

// migrate 执行 goose 版本化迁移。
//
//	go run ./cmd/migrate up
//	go run ./cmd/migrate status
//	go run ./cmd/migrate deploy-up
//	go run ./cmd/migrate -verify-target status
//	go run ./cmd/migrate -database kindergarten_migrate_test up
//
// 生产部署时由一次性迁移容器执行；应用进程启动不再建表。

import (
	"context"
	"database/sql"
	"flag"
	"log"
	"os"
	"strconv"

	mysqldrv "github.com/go-sql-driver/mysql"
	"github.com/pressly/goose/v3"

	"kindergarten-server/internal/config"
	migrations "kindergarten-server/migrations"
)

// Only the deployment runbook's commands are valid against a verified
// target. In particular, an omitted command must not default to "up".
func verifiedCommand(command string, args []string) (int64, bool) {
	switch command {
	case "deploy-up", "status":
		return 0, len(args) == 0
	case "up-to":
		if len(args) == 1 {
			n, err := strconv.ParseInt(args[0], 10, 64)
			return n, err == nil && n >= firstVerifiedStep && n <= stagedMigrationEnd && strconv.FormatInt(n, 10) == args[0]
		}
	}
	return 0, false
}

func main() {
	database := flag.String("database", "", "覆盖 DSN 中的数据库名（用于本地验证）")
	verifyTarget := flag.Bool("verify-target", false, "核对 MYSQL_DSN 与 API 配置使用同一数据库")
	flag.Parse()
	args := flag.Args()
	command := "up"
	if len(args) > 0 {
		command, args = args[0], args[1:]
	}
	if command == "deploy-up" && len(args) != 0 {
		log.Fatal("deploy-up does not accept arguments")
	}
	checkTarget := command == "deploy-up" || *verifyTarget
	var step int64
	if checkTarget {
		var valid bool
		step, valid = verifiedCommand(command, args)
		if !valid {
			log.Fatal("invalid verified migration command; use status, deploy-up or one approved up-to step")
		}
		flag.Visit(func(f *flag.Flag) {
			if f.Name == "database" {
				log.Fatal("-database is not allowed when verifying the migration target")
			}
		})
	}

	cfgPath := os.Getenv("CONFIG_PATH")
	if cfgPath == "" {
		cfgPath = "configs/app.ini"
	}
	var dsn string
	if checkTarget {
		dsn = os.Getenv("MYSQL_DSN")
		if err := verifyMigrationTarget(cfgPath, dsn); err != nil {
			log.Fatal(err)
		}
	} else {
		cfg, err := config.Load(cfgPath)
		if err != nil {
			log.Fatal("load config:", err)
		}
		if cfg.MySQL.DSN == "" {
			log.Fatal("MySQL DSN 为空")
		}
		dsn = cfg.MySQL.DSN
		if *database != "" {
			dsnCfg, parseErr := mysqldrv.ParseDSN(dsn)
			if parseErr != nil {
				log.Fatalf("parse DSN: %v", parseErr)
			}
			dsnCfg.DBName = *database
			dsn = dsnCfg.FormatDSN()
		}
	}

	db, err := sql.Open("mysql", dsn)
	if err != nil {
		log.Fatal("open:", err)
	}
	defer func() { _ = db.Close() }()

	goose.SetBaseFS(migrations.FS)
	if err := goose.SetDialect("mysql"); err != nil {
		log.Fatal("set dialect:", err)
	}

	ctx := context.Background()
	if step != 0 {
		err = checkVerifiedStep(ctx, db, step)
	} else {
		err = checkForwardMetadata(ctx, db, command, args)
	}
	if err != nil {
		log.Fatal(err)
	}
	gooseCommand := command
	if command == "deploy-up" {
		gooseCommand = "up"
	}
	if err := goose.RunContext(ctx, gooseCommand, db, ".", args...); err != nil {
		log.Fatalf("goose %s: %v", command, err)
	}
	log.Printf("goose %s completed", command)
}
