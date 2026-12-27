package repository

import (
	"context"
	"errors"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/domain"
)

// ErrOpaqueIdentifierConflict 表示唯一索引命中但微信标识并不相同。
// 不返回标识原值，不把冲突当作可创建新记录的未命中。
var ErrOpaqueIdentifierConflict = errors.New("OPAQUE_IDENTIFIER_CONFLICT")

// ClientRepo 小程序客户端注册表（#163）。
//
// 不提供删除方法：客户端退役只改 status，历史身份仍引用 app_id。
type ClientRepo struct {
	db      *gorm.DB
	syncing bool
}

func NewClientRepo(db *gorm.DB) *ClientRepo {
	return &ClientRepo{db: db}
}

// SyncTransaction 将一次启动的两端同步绑定到同一事务。归属预检可并发，
// 随后的注册表快照与角色复查必须用当前读，避免看到预检时的旧快照。
func (r *ClientRepo) SyncTransaction(ctx context.Context, apply func(*ClientRepo) error) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		return apply(&ClientRepo{db: tx, syncing: true})
	})
}

func (r *ClientRepo) listQuery(ctx context.Context) *gorm.DB {
	db := r.db.WithContext(ctx)
	if r.syncing {
		return db.Clauses(clause.Locking{Strength: "UPDATE"})
	}
	return db
}

func (r *ClientRepo) Create(ctx context.Context, client *domain.Client) error {
	return r.db.WithContext(ctx).Create(client).Error
}

// FindByAppID 未命中返回 (nil, nil)，与其他仓储一致：调用方据此决定是新建还是更新。
func (r *ClientRepo) FindByAppID(ctx context.Context, appID string) (*domain.Client, error) {
	var c domain.Client
	err := r.db.WithContext(ctx).Where("app_id = ?", appID).First(&c).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	// MySQL 的排序规则会折叠大小写，注册表命中后仍须按原始字节校验。
	if c.AppID != appID {
		return nil, ErrOpaqueIdentifierConflict
	}
	return &c, nil
}

// FindByRole 返回该角色的全部客户端（含 disabled），按 id 升序。
// 同步需要看到已停用的旧行才能判断 AppID 变更；登录侧应改用 FindEnabledByRole。
func (r *ClientRepo) FindByRole(ctx context.Context, role string) ([]domain.Client, error) {
	var rows []domain.Client
	err := r.listQuery(ctx).
		Where("role = ?", role).
		Order("id ASC").
		Find(&rows).Error
	return rows, err
}

func (r *ClientRepo) List(ctx context.Context) ([]domain.Client, error) {
	var rows []domain.Client
	err := r.listQuery(ctx).Order("id ASC").Find(&rows).Error
	return rows, err
}

// ManagedDedicatedClientIDs distinguishes an issued endpoint from a historical
// unowned row. Live requests still re-read the full authorization state.
func (r *ClientRepo) ManagedDedicatedClientIDs(ctx context.Context) (map[uint64]bool, error) {
	var ids []uint64
	err := r.db.WithContext(ctx).Table("miniapp_endpoints AS e").
		Joins("JOIN miniapp_pairs AS p ON p.kindergarten_id=e.kindergarten_id").
		Joins("JOIN kindergartens AS k ON k.id=p.kindergarten_id AND k.app_channel=?", domain.AppChannelDedicated).
		Joins("JOIN clients AS c ON c.id=e.client_id AND c.role=e.role AND c.scope_id=p.kindergarten_id AND c.scope_kind=?", domain.ClientScopeKindergarten).
		Pluck("e.client_id", &ids).Error
	if err != nil {
		return nil, err
	}
	out := make(map[uint64]bool, len(ids))
	for _, id := range ids {
		out[id] = true
	}
	return out, nil
}

func (r *ClientRepo) UpdateFields(ctx context.Context, id uint64, fields map[string]any) error {
	if len(fields) == 0 {
		return nil
	}
	return r.db.WithContext(ctx).
		Model(&domain.Client{}).
		Where("id = ?", id).
		Updates(fields).Error
}
