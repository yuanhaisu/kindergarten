package repository

import (
	"context"
	"errors"
	"strings"
	"time"

	mysqldriver "github.com/go-sql-driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/domain"
)

// IsDuplicateKey 判断错误是否为唯一键冲突（MySQL 1062 / gorm.ErrDuplicatedKey）。
// 仓储与合并流程共用这一处判断：并发下唯一索引才是最终裁决，
// 收款幂等、身份抢占、公开码重试都靠它映射成业务错误而不是 500。
func IsDuplicateKey(err error) bool {
	var me *mysqldriver.MySQLError
	if errors.As(err, &me) {
		return me.Number == 1062
	}
	return errors.Is(err, gorm.ErrDuplicatedKey)
}

// OrderNoUniqueKey 是订单号唯一约束在 MySQL 错误信息里的片段。goose 迁移建的是
// uk_order_no，AutoMigrate 建的是 idx_orders_order_no，两者都包含列名，
// 因此按它匹配而不是写死索引名。调用方应使用本常量，不要重复裸字面量。
const OrderNoUniqueKey = "order_no"

// IsDuplicateKeyFor 判断唯一键冲突（MySQL 1062）是否命中指定键名片段。
// 订单号的唯一索引在 goose 迁移里叫 uk_order_no，AutoMigrate 建的是
// idx_orders_order_no，两者都包含列名，所以按列名匹配而不是写死索引名。
// 无法从错误信息确认命中哪个键时一律返回 false——只有确认是目标键才允许重试，
// 其他唯一约束冲突必须原样抛给调用方。
func IsDuplicateKeyFor(err error, keyPart string) bool {
	var me *mysqldriver.MySQLError
	if errors.As(err, &me) {
		return me.Number == 1062 && strings.Contains(me.Message, keyPart)
	}
	return false
}

// OrderFilter 平台侧订单查询。平台查询必须显式给出过滤条件，
// 不允许复用按 kindergarten_id 自动过滤的园所仓储（design D9）。
// DateFrom/DateTo 为订单创建时间的左闭右开区间；Status 会在 List 内
// 按付款到期日翻译（expired 不是存储状态）。
type OrderFilter struct {
	KindergartenID  uint64
	Status          string
	DistributorID   uint64
	OrderNo         string
	DateFrom        *time.Time
	DateTo          *time.Time
	OutstandingOnly bool
	Page            int
	PageSize        int
}

func (f *OrderFilter) normalize() {
	if f.Page <= 0 {
		f.Page = 1
	}
	if f.PageSize <= 0 {
		f.PageSize = 20
	}
	if f.PageSize > 100 {
		f.PageSize = 100
	}
}

type OrderRepo struct {
	db *gorm.DB
}

func NewOrderRepo(db *gorm.DB) *OrderRepo {
	return &OrderRepo{db: db}
}

func (r *OrderRepo) Create(ctx context.Context, o *domain.Order) error {
	return r.db.WithContext(ctx).Create(o).Error
}

func (r *OrderRepo) FindByID(ctx context.Context, id uint64) (*domain.Order, error) {
	var o domain.Order
	err := r.db.WithContext(ctx).First(&o, id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	return &o, err
}

// FindOrderNumbersByIDs 读取现存订单的 ID 与订单号，供佣金台账补充展示字段。
func (r *OrderRepo) FindOrderNumbersByIDs(ctx context.Context, ids []uint64) (map[uint64]string, error) {
	numbers := make(map[uint64]string, len(ids))
	if len(ids) == 0 {
		return numbers, nil
	}
	var orders []struct {
		ID      uint64
		OrderNo string
	}
	if err := r.db.WithContext(ctx).Model(&domain.Order{}).Select("id", "order_no").
		Where("id IN ?", ids).Find(&orders).Error; err != nil {
		return nil, err
	}
	for _, order := range orders {
		numbers[order.ID] = order.OrderNo
	}
	return numbers, nil
}

func (r *OrderRepo) FindByIDForUpdate(ctx context.Context, tx *gorm.DB, id uint64) (*domain.Order, error) {
	var o domain.Order
	err := tx.WithContext(ctx).Clauses(clause.Locking{Strength: "UPDATE"}).First(&o, id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	return &o, err
}

// OrderWithPaid 订单列表行：订单本体 + 单次 LEFT JOIN 聚合出的已收金额。
// 聚合子查询排除软删收款，保证列表金额与收款明细一致（design D3）。
type OrderWithPaid struct {
	domain.Order
	PaidCents int64 `gorm:"column:paid_cents"`
}

// orderPaidJoin 一次聚合每张订单的已收净额，替代逐行 SumByOrder 的 N+1。
const orderPaidJoin = "LEFT JOIN (SELECT order_id, SUM(amount_cents) AS paid_cents FROM payments WHERE deleted_at IS NULL GROUP BY order_id) AS p ON p.order_id = orders.id"

func (r *OrderRepo) List(ctx context.Context, f OrderFilter) ([]OrderWithPaid, int64, error) {
	f.normalize()
	now := time.Now()
	// 到期日按日期比较：当天不算逾期，次日零时起才算。
	dayStart := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	q := r.db.WithContext(ctx).Model(&domain.Order{}).Joins(orderPaidJoin)
	if f.KindergartenID != 0 {
		q = q.Where("orders.kindergarten_id = ?", f.KindergartenID)
	}
	// 状态筛选在 SQL 中按付款到期日翻译：expired 不是唯一存储值——
	// Confirm/AddPayment 会把读时派生的状态写回 status，因此存储层也可能出现
	// expired。筛选必须同时覆盖「未收清且已过付款到期日」与这种已落库的 expired。
	switch f.Status {
	case "":
	case domain.OrderStatusExpired:
		q = q.Where("orders.status IN ?", []string{
			domain.OrderStatusUnpaid, domain.OrderStatusPartial, domain.OrderStatusExpired,
		}).Where("orders.pay_due_at < ?", dayStart)
	case domain.OrderStatusUnpaid, domain.OrderStatusPartial:
		q = q.Where("orders.status = ?", f.Status).Where("orders.pay_due_at >= ?", dayStart)
	default:
		q = q.Where("orders.status = ?", f.Status)
	}
	if f.DistributorID != 0 {
		q = q.Where("orders.distributor_id = ?", f.DistributorID)
	}
	if f.OrderNo != "" {
		q = q.Where("orders.order_no LIKE ?", "%"+f.OrderNo+"%")
	}
	if f.DateFrom != nil {
		q = q.Where("orders.created_at >= ?", *f.DateFrom)
	}
	if f.DateTo != nil {
		q = q.Where("orders.created_at < ?", *f.DateTo)
	}
	if f.OutstandingOnly {
		q = q.Where("orders.status <> ? AND COALESCE(p.paid_cents, 0) < orders.amount_due_cents",
			domain.OrderStatusCancelled)
	}
	var total int64
	if err := q.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var list []OrderWithPaid
	err := q.Session(&gorm.Session{}).
		Select("orders.*, COALESCE(p.paid_cents, 0) AS paid_cents").
		Order("orders.id DESC").
		Offset((f.Page - 1) * f.PageSize).
		Limit(f.PageSize).
		Scan(&list).Error
	return list, total, err
}

func (r *OrderRepo) Update(ctx context.Context, id uint64, cols map[string]any) error {
	if len(cols) == 0 {
		return nil
	}
	return r.db.WithContext(ctx).Model(&domain.Order{}).Where("id = ?", id).Updates(cols).Error
}

func (r *OrderRepo) UpdateTx(ctx context.Context, tx *gorm.DB, id uint64, cols map[string]any) error {
	if len(cols) == 0 {
		return nil
	}
	return tx.WithContext(ctx).Model(&domain.Order{}).Where("id = ?", id).Updates(cols).Error
}

// ConfirmTx 条件更新订单：仅当订单仍未确认、未取消时写入，返回实际影响行数。
// 这是确认幂等的最终裁决——调用方已持有该行的 FOR UPDATE 锁并复核过状态，
// 条件更新仍是防止「解锁后状态被并发改掉」的兜底；影响行数为 0 即视为重复确认。
func (r *OrderRepo) ConfirmTx(ctx context.Context, tx *gorm.DB, id uint64, cols map[string]any) (int64, error) {
	if len(cols) == 0 {
		return 0, nil
	}
	res := tx.WithContext(ctx).Model(&domain.Order{}).
		Where("id = ? AND confirmed_at IS NULL AND cancelled_at IS NULL", id).
		Updates(cols)
	return res.RowsAffected, res.Error
}

// FindLatestActiveByKindergarten 返回园所最近一张已确认且未取消的订单，
// 用于园所列表展示当前套餐名。
func (r *OrderRepo) FindLatestActiveByKindergarten(ctx context.Context, kindergartenID uint64) (*domain.Order, error) {
	var o domain.Order
	err := r.db.WithContext(ctx).
		Where("kindergarten_id = ? AND status <> ? AND confirmed_at IS NOT NULL", kindergartenID, domain.OrderStatusCancelled).
		Order("id DESC").
		First(&o).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	return &o, err
}

// LatestActivePlanSnapshotsByKindergartenIDs follows the single-garden lookup's
// highest-ID order, including when several orders have the same confirmation time.
func (r *OrderRepo) LatestActivePlanSnapshotsByKindergartenIDs(ctx context.Context, ids []uint64) (map[uint64]string, error) {
	snapshots := make(map[uint64]string, len(ids))
	if len(ids) == 0 {
		return snapshots, nil
	}
	db := r.db.WithContext(ctx)
	latestIDs := db.Model(&domain.Order{}).
		Select("MAX(id)").
		Where("kindergarten_id IN ? AND status <> ? AND confirmed_at IS NOT NULL", ids, domain.OrderStatusCancelled).
		Group("kindergarten_id")
	var rows []domain.Order
	if err := db.Select("kindergarten_id", "plan_snapshot").Where("id IN (?)", latestIDs).Find(&rows).Error; err != nil {
		return nil, err
	}
	for _, row := range rows {
		snapshots[row.KindergartenID] = row.PlanSnapshot
	}
	return snapshots, nil
}

// SumOutstanding 未收余额 = 未取消订单的 max(应收 - 已收, 0) 合计。
// 已收只计未删除收款；直接复用订单列表的 orderPaidJoin，避免两处聚合口径漂移。
func (r *OrderRepo) SumOutstanding(ctx context.Context) (int64, error) {
	var sum int64
	err := r.db.WithContext(ctx).Model(&domain.Order{}).Joins(orderPaidJoin).
		Where("orders.status <> ?", domain.OrderStatusCancelled).
		Select("COALESCE(SUM(GREATEST(orders.amount_due_cents - COALESCE(p.paid_cents, 0), 0)), 0)").
		Scan(&sum).Error
	return sum, err
}

// ListDueForExpiry 返回已过到期日但仍未收清、未取消的订单，供状态推进使用。
func (r *OrderRepo) ListDueForExpiry(ctx context.Context, before any) ([]domain.Order, error) {
	var list []domain.Order
	err := r.db.WithContext(ctx).
		Where("expires_at < ?", before).
		Where("status IN ?", []string{domain.OrderStatusUnpaid, domain.OrderStatusPartial}).
		Find(&list).Error
	return list, err
}

// PaymentRepo 收款登记。一张订单可有多笔，退款为负数。
type PaymentRepo struct {
	db *gorm.DB
}

func NewPaymentRepo(db *gorm.DB) *PaymentRepo {
	return &PaymentRepo{db: db}
}

func (r *PaymentRepo) Create(ctx context.Context, p *domain.Payment) error {
	return r.db.WithContext(ctx).Create(p).Error
}

func (r *PaymentRepo) CreateTx(ctx context.Context, tx *gorm.DB, p *domain.Payment) error {
	return tx.WithContext(ctx).Create(p).Error
}

// FindByIDForUpdateTx 在事务内锁定并读取单笔收款。退款校验先锁被退收款行，
// 并发退款会在此串行化，避免两笔退款同时通过可退金额校验。
func (r *PaymentRepo) FindByIDForUpdateTx(ctx context.Context, tx *gorm.DB, id uint64) (*domain.Payment, error) {
	var p domain.Payment
	err := tx.WithContext(ctx).
		Clauses(clause.Locking{Strength: "UPDATE"}).
		First(&p, id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	return &p, err
}

// FindByOrderAndIdempotencyKey 按「订单 + 幂等键」取首次落库的收款。
// 幂等键为 NULL 的旧收款不参与匹配。
func (r *PaymentRepo) FindByOrderAndIdempotencyKey(ctx context.Context, orderID uint64, key string) (*domain.Payment, error) {
	return r.findByOrderAndIdempotencyKey(ctx, r.db, orderID, key)
}

func (r *PaymentRepo) FindByOrderAndIdempotencyKeyTx(ctx context.Context, tx *gorm.DB, orderID uint64, key string) (*domain.Payment, error) {
	return r.findByOrderAndIdempotencyKey(ctx, tx, orderID, key)
}

func (r *PaymentRepo) findByOrderAndIdempotencyKey(ctx context.Context, db *gorm.DB, orderID uint64, key string) (*domain.Payment, error) {
	var p domain.Payment
	err := db.WithContext(ctx).
		Where("order_id = ? AND idempotency_key = ?", orderID, key).
		First(&p).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &p, nil
}

// SumRefundsOfTx 返回某笔原收款已被退款的金额（正数合计）。
func (r *PaymentRepo) SumRefundsOfTx(ctx context.Context, tx *gorm.DB, paymentID uint64) (int64, error) {
	var sum int64
	err := tx.WithContext(ctx).Model(&domain.Payment{}).
		Where("refund_of_payment_id = ?", paymentID).
		Select("COALESCE(SUM(-amount_cents), 0)").
		Scan(&sum).Error
	return sum, err
}

// SumReceivedBetween 统计 received_at 落在 [from, to) 的收款净额（含负数退款）。
// 看板的「本月实收」按服务器本地时区取自然月（design D7）。
func (r *PaymentRepo) SumReceivedBetween(ctx context.Context, from, to time.Time) (int64, error) {
	var sum int64
	err := r.db.WithContext(ctx).Model(&domain.Payment{}).
		Where("received_at >= ? AND received_at < ?", from, to).
		Select("COALESCE(SUM(amount_cents), 0)").
		Scan(&sum).Error
	return sum, err
}

func (r *PaymentRepo) ListByOrder(ctx context.Context, orderID uint64) ([]domain.Payment, error) {
	var list []domain.Payment
	err := r.db.WithContext(ctx).Where("order_id = ?", orderID).Order("id ASC").Find(&list).Error
	return list, err
}

// SumByOrder 已收金额 = 正数收款之和 + 负数退款之和。
func (r *PaymentRepo) SumByOrder(ctx context.Context, orderID uint64) (int64, error) {
	return r.sumByOrderTx(ctx, r.db, orderID)
}

func (r *PaymentRepo) SumByOrderTx(ctx context.Context, tx *gorm.DB, orderID uint64) (int64, error) {
	return r.sumByOrderTx(ctx, tx, orderID)
}

func (r *PaymentRepo) sumByOrderTx(ctx context.Context, db *gorm.DB, orderID uint64) (int64, error) {
	var sum int64
	err := db.WithContext(ctx).Model(&domain.Payment{}).
		Where("order_id = ?", orderID).
		Select("COALESCE(SUM(amount_cents), 0)").
		Scan(&sum).Error
	return sum, err
}
