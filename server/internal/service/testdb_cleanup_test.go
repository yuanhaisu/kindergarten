package service

import (
	"testing"
	"time"

	"gorm.io/gorm"
)

// closeServiceTestDB 限制单个测试的连接池并在用例结束时关闭，避免全量测试累积空闲连接。
func closeServiceTestDB(t *testing.T, db *gorm.DB) {
	t.Helper()
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatalf("get test database connection: %v", err)
	}
	sqlDB.SetMaxOpenConns(8)
	sqlDB.SetMaxIdleConns(2)
	sqlDB.SetConnMaxLifetime(30 * time.Minute)
	t.Cleanup(func() {
		if err := sqlDB.Close(); err != nil {
			t.Errorf("close test database connection: %v", err)
		}
	})
}
