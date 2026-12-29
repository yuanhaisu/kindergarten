package service

import (
	"context"
	"github.com/DATA-DOG/go-sqlmock"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"testing"
	"time"
)

func TestNoticeReviewGate(t *testing.T) {
	for _, tc := range []struct {
		name, config    string
		requested, want domain.NoticeStatus
		fail            bool
	}{
		{"off", `{"notice":{"need_audit":false}}`, 2, 2, false},
		{"on", `{"notice":{"need_audit":true}}`, 2, 4, false},
		{"default", `{"notice":{}}`, 1, 4, false},
		{"draft", "", 0, 0, false},
		{"rollback", "", 2, 4, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				mock.ExpectClose()
				if err := db.Close(); err != nil {
					t.Errorf("close mock database: %v", err)
				}
			})
			g, err := gorm.Open(mysql.New(mysql.Config{Conn: db, SkipInitializeWithVersion: true}), &gorm.Config{})
			if err != nil {
				t.Fatal(err)
			}
			mock.ExpectBegin()
			mock.ExpectQuery("SELECT .*kindergartens.*FOR UPDATE").WithArgs(12, 1).WillReturnRows(sqlmock.NewRows([]string{"id", "app_channel"}).AddRow(12, domain.AppChannelShared))
			if tc.requested != 0 {
				mock.ExpectQuery("SELECT .*kindergarten_app_settings").WillReturnRows(sqlmock.NewRows([]string{"extra_config"}).AddRow(tc.config))
			}
			if tc.want == 4 {
				mock.ExpectQuery("SELECT .*content_audits").WillReturnRows(sqlmock.NewRows([]string{"id"}))
				insert := mock.ExpectExec("INSERT INTO .content_audits")
				if tc.fail {
					insert.WillReturnError(gorm.ErrInvalidData)
				} else {
					insert.WillReturnResult(sqlmock.NewResult(10, 1))
				}
			}
			if tc.fail {
				mock.ExpectRollback()
			} else {
				mock.ExpectCommit()
			}
			n := &domain.Notice{KindergartenID: 12, CreatorID: 23, Status: tc.requested}
			if tc.requested == 2 {
				now := time.Now()
				n.PublishedAt = &now
			}
			status, err := submitNotice(context.Background(), repository.NewNoticeRepo(g), n, nil, func(_ *repository.NoticeRepo) error {
				if n.Status != tc.want || (n.Status == 4 && n.PublishedAt != nil) {
					t.Fatal("incorrect visibility at save")
				}
				n.ID = 9
				return nil
			})
			if (err != nil) != tc.fail || status != tc.want {
				t.Fatalf("status=%v err=%v", status, err)
			}
			if err := mock.ExpectationsWereMet(); err != nil {
				t.Fatal(err)
			}
		})
	}
}
