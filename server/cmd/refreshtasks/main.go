// refreshtasks 清空 kindergarten 4 的任务并重建演示任务。
//
// 用法：
//
//	SEED_ALLOW_DESTRUCTIVE=1 SEED_ALLOW_DEMO=1 go run ./cmd/refreshtasks
package main

import (
	"context"
	"fmt"
	"log"
	"time"

	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	gormlogger "gorm.io/gorm/logger"

	"kindergarten-server/cmd/internal/seedutil"
	"kindergarten-server/internal/config"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/service"
)

func main() {
	seedutil.RequireDestructiveOptIn("refreshtasks")
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() error {
	cfg, err := config.Load(seedutil.ConfigPath())
	if err != nil {
		return fmt.Errorf("load config: %w", err)
	}
	db, err := gorm.Open(mysql.Open(cfg.MySQL.DSN), &gorm.Config{Logger: gormlogger.Default.LogMode(gormlogger.Warn)})
	if err != nil {
		return fmt.Errorf("open database: %w", err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		return fmt.Errorf("get database connection: %w", err)
	}
	defer func() { _ = sqlDB.Close() }()

	if err := deleteOldTasks(context.Background(), db, 4); err != nil {
		return err
	}
	fmt.Println("Deleted old tasks")

	// 重建清晰中文任务
	today := time.Now()
	tasks := []domain.ParentTask{
		{KindergartenID: 4, ClassID: 6, CreatorID: 4, Title: "每日亲子阅读", Description: "每天陪伴孩子阅读15分钟，培养良好的阅读习惯，完成后拍照上传记录", Frequency: "daily", StartDate: today, EndDate: today.AddDate(0, 0, 14), Status: 1},
		{KindergartenID: 4, ClassID: 6, CreatorID: 4, Title: "家务小能手", Description: "鼓励孩子参与力所能及的家务劳动（整理玩具、叠衣服等），培养独立能力和责任感", Frequency: "daily", StartDate: today, EndDate: today.AddDate(0, 0, 14), Status: 1},
		{KindergartenID: 4, ClassID: 6, CreatorID: 4, Title: "户外运动挑战", Description: "每天户外运动30分钟（跑步、跳绳、球类等），强健体魄，记录运动瞬间", Frequency: "daily", StartDate: today, EndDate: today.AddDate(0, 0, 7), Status: 1},
		{KindergartenID: 4, ClassID: 1, CreatorID: 4, Title: "亲子阅读打卡", Description: "每天陪孩子读一本绘本，培养阅读兴趣", Frequency: "daily", StartDate: today, EndDate: today.AddDate(0, 0, 14), Status: 1},
	}
	for _, task := range tasks {
		if err := db.Create(&task).Error; err != nil {
			return fmt.Errorf("create task %q: %w", task.Title, err)
		}
		fmt.Printf("Created: id=%d title=%s\n", task.ID, task.Title)
	}
	return nil
}

// deleteOldTasks 复用生产任务级联，避免软删任务后遗留 append-only 历史。
func deleteOldTasks(ctx context.Context, db *gorm.DB, kindergartenID uint64) error {
	var taskIDs []uint64
	if err := db.WithContext(ctx).Model(&domain.ParentTask{}).
		Where("kindergarten_id = ? AND deleted_at IS NULL", kindergartenID).
		Pluck("id", &taskIDs).Error; err != nil {
		return fmt.Errorf("query old tasks: %w", err)
	}
	if len(taskIDs) == 0 {
		return nil
	}
	return db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		for _, taskID := range taskIDs {
			var locked domain.ParentTask
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
				Where("id = ? AND deleted_at IS NULL", taskID).First(&locked).Error; err != nil {
				return fmt.Errorf("lock task %d: %w", taskID, err)
			}
			if err := service.DeleteTaskCascade(ctx, tx, taskID); err != nil {
				return fmt.Errorf("delete task %d: %w", taskID, err)
			}
		}
		return nil
	})
}
