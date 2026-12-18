package main

import (
	"encoding/json"
	"flag"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
	"kindergarten-server/internal/demo"
	"log"
	"os"
	"strconv"
)

func main() {
	template := flag.String("template", "standard", "standard or link")
	flag.Parse()
	db, err := gorm.Open(mysql.Open(os.Getenv("MYSQL_DSN")), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		log.Fatal("演示数据库连接失败")
	}
	switch flag.Arg(0) {
	case "guard":
		if err = demo.Guard(db); err != nil {
			log.Fatal(err)
		}
	case "init":
		err = demo.Initialize(db, *template, os.Getenv("DEMO_API_ORIGIN"), os.Getenv("DEMO_ADMIN_PASSWORD"), os.Getenv("DEMO_PRINCIPAL_PASSWORD"))
		if err != nil {
			log.Fatal(err)
		}
	case "check", "prepare":
		var id uint64
		if err = db.Table("platform_admins").Where("username=? AND status=1 AND deleted_at IS NULL", "demo_ops").Select("id").Take(&id).Error; err != nil {
			log.Fatal("请先初始化")
		}
		var revision int
		if err = db.Table("demo_workspace").Where("id=1").Select("revision").Take(&revision).Error; err != nil {
			log.Fatal(err)
		}
		result, err := demo.Run(db, flag.Arg(0), strconv.FormatUint(id, 10), revision)
		if err != nil {
			log.Fatal(err)
		}
		if err = json.NewEncoder(os.Stdout).Encode(result); err != nil {
			log.Fatal(err)
		}
	default:
		log.Fatal("demo [-template standard|link] init | prepare | check")
	}
}
