package main

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"flag"
	"fmt"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
	"kindergarten-server/internal/demo"
	"log"
	"os"
	"strconv"
)

//go:embed portrait_book.html
var bookTemplate []byte

func main() {
	template := flag.String("template", "standard", "standard, link, taoyuan or portrait")
	flag.Parse()
	if *template == "portrait" || os.Getenv("DEMO_PORTRAIT_DIR") != "" {
		if m, e := demo.PortraitAssets(); e != nil || len(m) == 0 {
			log.Fatal("请核对写实演示素材包")
		}
	}
	db, err := gorm.Open(mysql.Open(os.Getenv("MYSQL_DSN")), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		log.Fatal("演示数据库连接失败")
	}
	switch flag.Arg(0) {
	case "guard":
		registered, e := demo.InstallState(db, os.Getenv("DEMO_API_ORIGIN"), *template)
		if e != nil {
			log.Fatal(e)
		}
		if registered {
			fmt.Println("enrolled")
		} else {
			fmt.Println("empty")
		}
	case "init":
		err = demo.Initialize(db, *template, os.Getenv("DEMO_API_ORIGIN"), os.Getenv("DEMO_ADMIN_PASSWORD"), os.Getenv("DEMO_PRINCIPAL_PASSWORD"))
		if err != nil {
			log.Fatal(err)
		}
	case "brand":
		if *template != "portrait" {
			log.Fatal("仅新版写实演示可用")
		}
		if err = demo.InstallPortraitMark(db); err != nil {
			log.Fatal(err)
		}
	case "book":
		if *template != "portrait" {
			log.Fatal("仅新版写实演示可用")
		}
		book, err := demo.ExportPortraitBook(db)
		if err != nil {
			log.Fatal(err)
		}
		content, err := json.Marshal(book)
		if err != nil {
			log.Fatal(err)
		}
		if _, err = os.Stdout.Write(bytes.Replace(bookTemplate, []byte("/*PORTRAIT_KIT*/"), content, 1)); err != nil {
			log.Fatal("未能写出本机试讲册")
		}
	case "inventory":
		manifest, err := demo.PortraitInventory(db)
		if err != nil {
			log.Fatal(err)
		}
		enc := json.NewEncoder(os.Stdout)
		enc.SetIndent("", "  ")
		if err = enc.Encode(manifest); err != nil {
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
		log.Fatal("demo [-template standard|link|taoyuan|portrait] guard | init | brand | prepare | check | inventory | book")
	}
}
