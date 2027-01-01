package repository

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
)

// AlbumRepo 班级相册的数据访问。所有方法都按 kindergarten_id + class_id 收敛，
// 调用方（teacher service）不允许传入其它班级的上下文。
type AlbumRepo struct {
	db *gorm.DB
}

// ErrAlbumNotFound 相册在事务内已不存在或已软删（读到之后被并发删除）。
// service 映射为 404，绝不能在孤儿相册上继续写照片与关联。
var ErrAlbumNotFound = errors.New("album not found")

func NewAlbumRepo(db *gorm.DB) *AlbumRepo {
	return &AlbumRepo{db: db}
}

// AlbumStats 统计卡三项。monthly_new 按 album_date 所在自然月，不是创建时间。
type AlbumStats struct {
	TotalPhotos int64 `gorm:"column:total_photos"`
	MonthlyNew  int64 `gorm:"column:monthly_new"`
	AlbumCount  int64 `gorm:"column:album_count"`
}

// AlbumStudentRow 相册级/照片级关联幼儿的展示字段。
type AlbumStudentRow struct {
	StudentID uint64 `gorm:"column:student_id"`
	Name      string `gorm:"column:name"`
	Avatar    string `gorm:"column:avatar"`
}

// AlbumPhotoStudentRow 照片级关联幼儿，带照片 ID 供批量分组。
type AlbumPhotoStudentRow struct {
	PhotoID   uint64 `gorm:"column:photo_id"`
	StudentID uint64 `gorm:"column:student_id"`
	Name      string `gorm:"column:name"`
	Avatar    string `gorm:"column:avatar"`
}

// Stats 一次聚合出三项统计，避免三趟查询读到不同快照。
// 只统计已发布相册：草稿/已下架是老师的编辑中状态，不是对家长可见的内容；
// 软删由 GORM 的 deleted_at 条件自动排除。
func (r *AlbumRepo) Stats(
	ctx context.Context,
	kindergartenID, classID uint64,
	monthStart, monthEnd time.Time,
) (AlbumStats, error) {
	var out AlbumStats
	err := r.db.WithContext(ctx).Model(&domain.Album{}).
		Select(`COALESCE(SUM(photo_count), 0) AS total_photos,
			COALESCE(SUM(CASE WHEN album_date >= ? AND album_date < ? THEN photo_count ELSE 0 END), 0) AS monthly_new,
			COUNT(*) AS album_count`, monthStart, monthEnd).
		Where("kindergarten_id = ? AND class_id = ? AND status = ?",
			kindergartenID, classID, domain.AlbumStatusPublished).
		Scan(&out).Error
	return out, err
}

// List 本班相册分页，按相册日期倒序；同日按 id 倒序保证顺序稳定。
// category 为空表示不筛选（「全部」）；status 为空表示返回全部状态（老师端默认）。
func (r *AlbumRepo) List(
	ctx context.Context,
	kindergartenID, classID uint64,
	category domain.AlbumCategory,
	status string,
	offset, limit int,
) ([]domain.Album, int64, error) {
	base := r.db.WithContext(ctx).Model(&domain.Album{}).
		Where("kindergarten_id = ? AND class_id = ?", kindergartenID, classID)
	if category != "" {
		base = base.Where("category = ?", category)
	}
	if status != "" {
		base = base.Where("status = ?", status)
	}

	var total int64
	if err := base.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}

	var list []domain.Album
	err := base.Session(&gorm.Session{}).
		Order("album_date DESC, id DESC").
		Offset(offset).Limit(limit).
		Find(&list).Error
	return list, total, err
}

// StudentAlbumQuery 家长媒体的相册可见集合：当前班级的全部已发布相册，加上同园内
// 通过相册级或照片级参与关联明确包含当前孩子的历史相册。转班后旧班级资源因此保留，
// 未关联的其它班级相册仍不可见。EXISTS 不产生重复行，Count 与分页口径一致。
func (r *AlbumRepo) StudentAlbumQuery(
	ctx context.Context,
	kindergartenID, classID, studentID uint64,
) *gorm.DB {
	return r.db.WithContext(ctx).Model(&domain.Album{}).
		Where("kindergarten_id = ? AND status = ?", kindergartenID, domain.AlbumStatusPublished).
		Where(`(class_id = ?
			OR EXISTS (SELECT 1 FROM album_students ast
				WHERE ast.album_id = albums.id AND ast.student_id = ? AND ast.kindergarten_id = ? AND ast.deleted_at IS NULL)
			OR EXISTS (SELECT 1 FROM album_photo_students aps
				INNER JOIN album_photos ap ON ap.id = aps.photo_id AND ap.deleted_at IS NULL
				WHERE ap.album_id = albums.id AND aps.student_id = ? AND aps.kindergarten_id = ? AND aps.deleted_at IS NULL))`,
			classID, studentID, kindergartenID, studentID, kindergartenID)
}

// ListForStudent 家长端相册分页：当前班级 + 明确关联当前孩子的历史班级相册。
func (r *AlbumRepo) ListForStudent(
	ctx context.Context,
	kindergartenID, classID, studentID uint64,
	offset, limit int,
) ([]domain.Album, int64, error) {
	base := r.StudentAlbumQuery(ctx, kindergartenID, classID, studentID)
	var total int64
	if err := base.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var list []domain.Album
	err := base.Session(&gorm.Session{}).
		Order("album_date DESC, id DESC").
		Offset(offset).Limit(limit).
		Find(&list).Error
	return list, total, err
}

// ListAllForStudent 成长相册聚合用：一次取齐当前孩子可见的已发布相册，不分页。
func (r *AlbumRepo) ListAllForStudent(
	ctx context.Context,
	kindergartenID, classID, studentID uint64,
) ([]domain.Album, error) {
	// Start each branch from its class or student index. The correlated OR in
	// StudentAlbumQuery can scan the tenant's album and photo history here.
	var list []domain.Album
	err := r.db.WithContext(ctx).
		Joins(`JOIN (
			SELECT id FROM albums
			WHERE kindergarten_id = ? AND class_id = ? AND status = ? AND deleted_at IS NULL
			UNION DISTINCT
			SELECT album_id FROM album_students
			WHERE student_id = ? AND kindergarten_id = ? AND deleted_at IS NULL
			UNION DISTINCT
			SELECT ap.album_id FROM album_photo_students aps
			JOIN album_photos ap ON ap.id = aps.photo_id AND ap.deleted_at IS NULL
			WHERE aps.student_id = ? AND aps.kindergarten_id = ? AND aps.deleted_at IS NULL
		) AS visible_album_ids ON visible_album_ids.id = albums.id`,
			kindergartenID, classID, domain.AlbumStatusPublished, studentID, kindergartenID, studentID, kindergartenID).
		Where("albums.kindergarten_id = ? AND albums.status = ?", kindergartenID, domain.AlbumStatusPublished).
		Order("albums.album_date DESC, albums.id DESC").
		Find(&list).Error
	return list, err
}

// FindByIDForStudent 家长端详情：只允许当前班级或明确关联当前孩子的历史相册。
// 跨园、未关联其它班级、草稿/下架/软删与不存在同样返回 nil。
func (r *AlbumRepo) FindByIDForStudent(
	ctx context.Context,
	kindergartenID, classID, studentID, albumID uint64,
) (*domain.Album, error) {
	var album domain.Album
	err := r.StudentAlbumQuery(ctx, kindergartenID, classID, studentID).
		Where("id = ?", albumID).
		First(&album).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &album, nil
}

// FindByID 只在本班范围内查找；跨班/跨园与不存在同样返回 (nil, nil)，
// 由 service 统一映射为 404，不泄露其它班级数据是否存在。
func (r *AlbumRepo) FindByID(ctx context.Context, kindergartenID, classID, id uint64) (*domain.Album, error) {
	return r.findByID(ctx, kindergartenID, classID, id)
}

// FindByIDAnyStatus 老师读详情用：明确表示不按发布状态过滤，
// 草稿与已下架相册在老师端仍要能看到（家长端另有只查 published 的入口）。
func (r *AlbumRepo) FindByIDAnyStatus(ctx context.Context, kindergartenID, classID, id uint64) (*domain.Album, error) {
	return r.findByID(ctx, kindergartenID, classID, id)
}

func (r *AlbumRepo) findByID(ctx context.Context, kindergartenID, classID, id uint64) (*domain.Album, error) {
	var a domain.Album
	err := r.db.WithContext(ctx).
		Where("kindergarten_id = ? AND class_id = ? AND id = ?", kindergartenID, classID, id).
		First(&a).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, err
	}
	return &a, nil
}

// ListPhotos 相册照片按创建时的提交顺序返回；id 作为同 sort_num 的兜底，顺序稳定。
func (r *AlbumRepo) ListPhotos(ctx context.Context, albumID uint64) ([]domain.AlbumPhoto, error) {
	var list []domain.AlbumPhoto
	err := r.db.WithContext(ctx).
		Where("album_id = ?", albumID).
		Order("sort_num ASC, id ASC").
		Find(&list).Error
	return list, err
}

// ListPhotosWithStudents 一次取齐相册照片与照片级幼儿关联：
// 两条查询（照片、关联+幼儿），不做「每张照片再查一次」的 N+1。
// 用 LEFT JOIN 而非 INNER JOIN：学生被软删后关联行仍要参与隐私判断，
// 只是姓名/头像为空。
func (r *AlbumRepo) ListPhotosWithStudents(
	ctx context.Context,
	albumID uint64,
) ([]domain.AlbumPhoto, map[uint64][]AlbumStudentRow, error) {
	photos, err := r.ListPhotos(ctx, albumID)
	if err != nil {
		return nil, nil, err
	}
	out := make(map[uint64][]AlbumStudentRow, len(photos))
	if len(photos) == 0 {
		return photos, out, nil
	}
	photoIDs := make([]uint64, 0, len(photos))
	for _, p := range photos {
		photoIDs = append(photoIDs, p.ID)
	}
	var rows []AlbumPhotoStudentRow
	if err := r.db.WithContext(ctx).Table("album_photo_students AS aps").
		Select("aps.photo_id, aps.student_id, s.name, s.avatar").
		Joins("LEFT JOIN students s ON s.id = aps.student_id AND s.deleted_at IS NULL").
		Where("aps.photo_id IN ? AND aps.deleted_at IS NULL", photoIDs).
		Order("aps.id ASC").
		Scan(&rows).Error; err != nil {
		return nil, nil, err
	}
	for _, row := range rows {
		out[row.PhotoID] = append(out[row.PhotoID], AlbumStudentRow{
			StudentID: row.StudentID, Name: row.Name, Avatar: row.Avatar,
		})
	}
	return photos, out, nil
}

// ListAlbumStudents 相册级参与幼儿（批量参与者的兜底口径）。
func (r *AlbumRepo) ListAlbumStudents(ctx context.Context, albumID uint64) ([]AlbumStudentRow, error) {
	var rows []AlbumStudentRow
	err := r.db.WithContext(ctx).Table("album_students AS ast").
		Select("ast.student_id, s.name, s.avatar").
		Joins("LEFT JOIN students s ON s.id = ast.student_id AND s.deleted_at IS NULL").
		Where("ast.album_id = ? AND ast.deleted_at IS NULL", albumID).
		Order("ast.id ASC").
		Scan(&rows).Error
	return rows, err
}

// ListFirstPhotoURLs 按 sort_num、id 返回每个相册的封面 URL，空相册返回空切片。
func (r *AlbumRepo) ListFirstPhotoURLs(
	ctx context.Context,
	albumIDs []uint64,
	perAlbum int,
) (map[uint64][]string, error) {
	out := make(map[uint64][]string, len(albumIDs))
	if perAlbum <= 0 {
		return out, nil
	}

	// MySQL 5.7 支持 UNION ALL 子查询中的 ORDER BY 和 LIMIT。每批最多
	// 覆盖老师端的一页并只回传封面字段，避免在 Go 侧扫描相册的全部照片。
	const batchSize = 50
	const firstPhotos = " FROM album_photos WHERE album_id = ? AND deleted_at IS NULL ORDER BY sort_num, id LIMIT ?"
	for batch := range slices.Chunk(dedupeIDs(albumIDs), batchSize) {
		args := make([]any, 0, 2*len(batch))
		for _, id := range batch {
			args = append(args, id, perAlbum)
			out[id] = []string{}
		}

		query := "SELECT album_id, file_url" + firstPhotos
		if len(batch) > 1 {
			const branch = "(SELECT album_id, file_url, sort_num, id" + firstPhotos + ")"
			albumQueries := strings.Repeat(branch+" UNION ALL ", len(batch)-1) + branch
			query = "SELECT album_id, file_url FROM (" + albumQueries + ") AS covers ORDER BY album_id, sort_num, id"
		}
		var rows []struct {
			AlbumID uint64
			FileURL string
		}
		if err := r.db.WithContext(ctx).Raw(query, args...).Scan(&rows).Error; err != nil {
			return nil, err
		}
		for _, row := range rows {
			out[row.AlbumID] = append(out[row.AlbumID], row.FileURL)
		}
	}
	return out, nil
}

// ListPhotosByAlbumIDs 家长端列表批量取整页相册的全部照片：一次查询覆盖整页，
// 服务层用它聚合「当前家长可见张数」与封面，避免逐相册再查一次（design D4）。
// 顺序按 album_id + sort_num + id，与详情口径一致，过滤后相对顺序不变。
func (r *AlbumRepo) ListPhotosByAlbumIDs(
	ctx context.Context,
	albumIDs []uint64,
) (map[uint64][]domain.AlbumPhoto, error) {
	out := make(map[uint64][]domain.AlbumPhoto, len(albumIDs))
	if len(albumIDs) == 0 {
		return out, nil
	}
	var photos []domain.AlbumPhoto
	err := r.db.WithContext(ctx).
		Where("album_id IN ?", albumIDs).
		Order("album_id ASC, sort_num ASC, id ASC").
		Find(&photos).Error
	if err != nil {
		return nil, err
	}
	for _, p := range photos {
		out[p.AlbumID] = append(out[p.AlbumID], p)
	}
	return out, nil
}

// ListPhotoStudentIDsByPhotoIDs 批量取照片级幼儿关联，只返回 ID 集合：
// 家长端只用它做可见性判断，不展示其他幼儿的姓名/头像（那会泄露班里其他孩子）。
func (r *AlbumRepo) ListPhotoStudentIDsByPhotoIDs(
	ctx context.Context,
	photoIDs []uint64,
) (map[uint64][]uint64, error) {
	out := make(map[uint64][]uint64, len(photoIDs))
	if len(photoIDs) == 0 {
		return out, nil
	}
	type row struct {
		PhotoID   uint64 `gorm:"column:photo_id"`
		StudentID uint64 `gorm:"column:student_id"`
	}
	var rows []row
	err := r.db.WithContext(ctx).Table("album_photo_students").
		Select("photo_id, student_id").
		Where("photo_id IN ? AND deleted_at IS NULL", photoIDs).
		Order("id ASC").
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		out[row.PhotoID] = append(out[row.PhotoID], row.StudentID)
	}
	return out, nil
}

// ListAlbumStudentIDsByAlbumIDs 批量取相册级参与幼儿 ID：整页一次查询，
// 作为照片未逐张标记时的可见性兜底（design D4 第 3 步）。
func (r *AlbumRepo) ListAlbumStudentIDsByAlbumIDs(
	ctx context.Context,
	albumIDs []uint64,
) (map[uint64][]uint64, error) {
	out := make(map[uint64][]uint64, len(albumIDs))
	if len(albumIDs) == 0 {
		return out, nil
	}
	type row struct {
		AlbumID   uint64 `gorm:"column:album_id"`
		StudentID uint64 `gorm:"column:student_id"`
	}
	var rows []row
	err := r.db.WithContext(ctx).Table("album_students").
		Select("album_id, student_id").
		Where("album_id IN ? AND deleted_at IS NULL", albumIDs).
		Order("id ASC").
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		out[row.AlbumID] = append(out[row.AlbumID], row.StudentID)
	}
	return out, nil
}

// Create 事务写入相册、照片、相册级参与者与照片级幼儿：
// 任一环节失败整单回滚，不留半条相册或孤立关联。
// sort_num 一律按切片下标重写，调用方传入的 SortNum 视为无效输入。
func (r *AlbumRepo) Create(
	ctx context.Context,
	album *domain.Album,
	photos []domain.AlbumPhoto,
	participants []uint64,
	photoStudents [][]uint64,
) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(album).Error; err != nil {
			return err
		}
		photoIDs, err := insertAlbumPhotos(tx, album.ID, photos)
		if err != nil {
			return err
		}
		if err := replaceAlbumStudents(tx, album.ID, album.KindergartenID, participants); err != nil {
			return err
		}
		return replaceAlbumPhotoStudents(tx, album.KindergartenID, photoIDs, photoStudents)
	})
}

// Update 编辑相册：同一事务内更新可编辑字段、同步照片（提交了 id 的保留原 ID，
// 未提交的硬删）、重算 cover_url/photo_count，并整体替换两级幼儿关联。
// 保留照片 ID 是为了让端上正在展示的图片 ID 在编辑后仍然有效；
// 未提交的照片从相册移除属于内容编辑而非审计删除，因此硬删，不占软删行。
func (r *AlbumRepo) Update(
	ctx context.Context,
	album *domain.Album,
	photos []domain.AlbumPhoto,
	participants []uint64,
	photoStudents [][]uint64,
) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		res := tx.Model(&domain.Album{}).
			Where("id = ? AND kindergarten_id = ? AND class_id = ?", album.ID, album.KindergartenID, album.ClassID).
			Updates(map[string]any{
				"title":       album.Title,
				"category":    album.Category,
				"album_date":  album.AlbumDate,
				"cover_url":   album.CoverURL,
				"photo_count": album.PhotoCount,
			})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			// 读到时还存在、进事务前被并发软删/移走：不能继续把照片与关联
			// 写到孤儿相册上。整单回滚，由 service 映射为 404。
			return ErrAlbumNotFound
		}

		var existing []domain.AlbumPhoto
		if err := tx.Where("album_id = ?", album.ID).Find(&existing).Error; err != nil {
			return err
		}
		existingSet := make(map[uint64]bool, len(existing))
		for _, p := range existing {
			existingSet[p.ID] = true
		}

		photoIDs := make([]uint64, len(photos))
		submitted := make(map[uint64]bool, len(photos))
		for i := range photos {
			if photos[i].ID != 0 {
				if !existingSet[photos[i].ID] || submitted[photos[i].ID] {
					return fmt.Errorf("album photo %d 不属于相册 %d 或重复提交", photos[i].ID, album.ID)
				}
				if err := tx.Model(&domain.AlbumPhoto{}).
					Where("id = ? AND album_id = ?", photos[i].ID, album.ID).
					Updates(map[string]any{
						"file_id":            photos[i].FileID,
						"subjects_confirmed": photos[i].SubjectsConfirmed,
						"file_url":           photos[i].FileURL,
						"thumb_url":          photos[i].ThumbURL,
						"width":              photos[i].Width,
						"height":             photos[i].Height,
						"sort_num":           i,
					}).Error; err != nil {
					return err
				}
				photoIDs[i] = photos[i].ID
			} else {
				// 新增到已发布相册的照片在此次保存时首次发布。
				if album.Status == domain.AlbumStatusPublished {
					now := time.Now()
					photos[i].FirstPublishedAt = &now
				}
				row := photos[i]
				row.AlbumID = album.ID
				row.SortNum = i
				if err := tx.Create(&row).Error; err != nil {
					return err
				}
				photoIDs[i] = row.ID
			}
			submitted[photoIDs[i]] = true
		}

		removed := make([]uint64, 0, len(existing))
		for _, p := range existing {
			if !submitted[p.ID] {
				removed = append(removed, p.ID)
			}
		}
		if len(removed) > 0 {
			if err := tx.Unscoped().Where("photo_id IN ?", removed).Delete(&domain.AlbumPhotoStudent{}).Error; err != nil {
				return err
			}
			if err := tx.Unscoped().Where("id IN ?", removed).Delete(&domain.AlbumPhoto{}).Error; err != nil {
				return err
			}
		}

		if err := replaceAlbumStudents(tx, album.ID, album.KindergartenID, participants); err != nil {
			return err
		}
		return replaceAlbumPhotoStudents(tx, album.KindergartenID, photoIDs, photoStudents)
	})
}

// UpdateStatus 原子状态迁移：只有当前状态在 from 中才更新，返回是否命中。
// 状态机检查在 service 侧做（区分 404 与 422），这里用 status IN 兜住并发二次点击。
func (r *AlbumRepo) UpdateStatus(
	ctx context.Context,
	kindergartenID, classID, id uint64,
	from []string,
	to string,
	publishedAt *time.Time,
	publishedBy uint64,
) (bool, error) {
	var changed bool
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		res := tx.Model(&domain.Album{}).
			Where("id = ? AND kindergarten_id = ? AND class_id = ? AND status IN ?", id, kindergartenID, classID, from).
			Updates(map[string]any{
				"status":       to,
				"published_at": publishedAt,
				"published_by": publishedBy,
			})
		if res.Error != nil {
			return res.Error
		}
		changed = res.RowsAffected > 0
		if changed && to == domain.AlbumStatusPublished && publishedAt != nil {
			return tx.Model(&domain.AlbumPhoto{}).Where("album_id=? AND first_published_at IS NULL", id).UpdateColumn("first_published_at", publishedAt).Error
		}
		return nil
	})
	return changed && err == nil, err
}

// SoftDelete 软删相册。返回 false 表示已不存在/已删除/跨班跨园，由 service 映射 404。
func (r *AlbumRepo) SoftDelete(ctx context.Context, kindergartenID, classID, id uint64) (bool, error) {
	res := r.db.WithContext(ctx).
		Where("id = ? AND kindergarten_id = ? AND class_id = ?", id, kindergartenID, classID).
		Delete(&domain.Album{})
	if res.Error != nil {
		return false, res.Error
	}
	return res.RowsAffected > 0, nil
}

// AdminAlbumRow 管理端列表/详情行：相册元信息 + 班级名 + 创建人昵称。
// 管理端按园所收敛而不限定班级，因此不能复用老师端的 class-scoped 方法。
type AdminAlbumRow struct {
	ID              uint64     `gorm:"column:id"`
	ClassID         uint64     `gorm:"column:class_id"`
	ClassName       string     `gorm:"column:class_name"`
	Title           string     `gorm:"column:title"`
	Category        string     `gorm:"column:category"`
	AlbumDate       time.Time  `gorm:"column:album_date"`
	PhotoCount      int        `gorm:"column:photo_count"`
	Status          string     `gorm:"column:status"`
	PublishedAt     *time.Time `gorm:"column:published_at"`
	CreatorID       uint64     `gorm:"column:creator_id"`
	CreatorNickname string     `gorm:"column:creator_nickname"`
}

var adminAlbumSelect = `a.id, a.class_id, COALESCE(c.name, '') AS class_name,
	a.title, a.category, a.album_date, a.photo_count, a.status, a.published_at,
	a.creator_id, ` + RosterNicknameSQL("u", "a.kindergarten_id", "") + ` AS creator_nickname`

// adminAlbums 管理端共享查询骨架：园所收敛 + 未软删 + 班级/创建人展示字段。
// classes/users 都是 BaseModel（无软删），LEFT JOIN 只为不因脏数据丢相册行。
func (r *AlbumRepo) adminAlbums(ctx context.Context, kindergartenID uint64) *gorm.DB {
	return r.db.WithContext(ctx).Table("albums AS a").
		Joins("LEFT JOIN classes c ON c.id = a.class_id").
		Joins("LEFT JOIN users u ON u.id = a.creator_id").
		Where("a.kindergarten_id = ? AND a.deleted_at IS NULL", kindergartenID)
}

// AdminList 管理端相册分页：本园全部班级，可选班级/分类/状态筛选。
// 排序与老师端一致：相册日期倒序，同日按 id 倒序保证顺序稳定。
func (r *AlbumRepo) AdminList(
	ctx context.Context,
	kindergartenID, classID uint64,
	category domain.AlbumCategory,
	status string,
	offset, limit int,
) ([]AdminAlbumRow, int64, error) {
	base := r.adminAlbums(ctx, kindergartenID)
	if classID > 0 {
		base = base.Where("a.class_id = ?", classID)
	}
	if category != "" {
		base = base.Where("a.category = ?", category)
	}
	if status != "" {
		base = base.Where("a.status = ?", status)
	}

	var total int64
	if err := base.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}

	var rows []AdminAlbumRow
	err := base.Session(&gorm.Session{}).
		Select(adminAlbumSelect).
		Order("a.album_date DESC, a.id DESC").
		Offset(offset).Limit(limit).
		Scan(&rows).Error
	return rows, total, err
}

// AdminFindByID 管理端详情：只按园所收敛。跨园、软删与不存在同样返回 (nil, nil)，
// 由 service 统一映射 404，不泄露其它园所数据是否存在。
func (r *AlbumRepo) AdminFindByID(ctx context.Context, kindergartenID, id uint64) (*AdminAlbumRow, error) {
	var row AdminAlbumRow
	err := r.adminAlbums(ctx, kindergartenID).
		Select(adminAlbumSelect).
		Where("a.id = ?", id).
		Take(&row).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, err
	}
	return &row, nil
}

// FindFilesUnderKindergartenTeachers 校验 file_id 的园所归属：
// 过滤明确的跨园来源。旧空来源仅供共享路径，专属写入另验上传授权。
// 只认识本园 teacher 角色的上传者；管理员/家长上传的文件不能挂进班级相册。
func (r *AlbumRepo) FindFilesUnderKindergartenTeachers(
	ctx context.Context,
	kindergartenID uint64,
	ids []uint64,
) (map[uint64]domain.File, error) {
	out := make(map[uint64]domain.File, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	var rows []domain.File
	err := r.db.WithContext(ctx).Table("files AS f").
		Select("f.*").
		Where("(f.kindergarten_id IS NULL OR f.kindergarten_id=?)", kindergartenID).
		Where("f.id IN ? AND f.deleted_at IS NULL", ids).
		Where(`EXISTS (SELECT 1 FROM user_roles ur
			WHERE ur.user_id = f.user_id AND ur.role = 'teacher'
			  AND ur.kindergarten_id = ? AND ur.deleted_at IS NULL)`, kindergartenID).
		Find(&rows).Error
	if err != nil {
		return nil, err
	}
	for _, f := range rows {
		out[f.ID] = f
	}
	return out, nil
}

// FindFilesByURLUnderKindergartenTeachers 从成长记录选图时没有 file_id 可用
// （growth_media 只存 URL 快照），按 file_url 反查文件行——与迁移 SQL 的回填
// 口径一致：同一 URL 命中多行视为歧义，宁可不填 file_id，也不猜。
func (r *AlbumRepo) FindFilesByURLUnderKindergartenTeachers(
	ctx context.Context,
	kindergartenID uint64,
	urls []string,
) (map[string]domain.File, error) {
	out := make(map[string]domain.File, len(urls))
	if len(urls) == 0 {
		return out, nil
	}
	var rows []domain.File
	err := r.db.WithContext(ctx).Table("files AS f").
		Select("f.*").
		Where("(f.kindergarten_id IS NULL OR f.kindergarten_id=?)", kindergartenID).
		Where("f.file_url IN ? AND f.deleted_at IS NULL", urls).
		Where(`EXISTS (SELECT 1 FROM user_roles ur
			WHERE ur.user_id = f.user_id AND ur.role = 'teacher'
			  AND ur.kindergarten_id = ? AND ur.deleted_at IS NULL)`, kindergartenID).
		Find(&rows).Error
	if err != nil {
		return nil, err
	}
	grouped := make(map[string][]domain.File, len(rows))
	for _, f := range rows {
		grouped[f.FileURL] = append(grouped[f.FileURL], f)
	}
	for url, files := range grouped {
		if len(files) == 1 {
			out[url] = files[0]
		}
	}
	return out, nil
}

// FindStudentsInClass 显式参与幼儿必须属于本园本班；返回命中集合供 service 判缺。
func (r *AlbumRepo) FindStudentsInClass(
	ctx context.Context,
	kindergartenID, classID uint64,
	ids []uint64,
) (map[uint64]domain.Student, error) {
	out := make(map[uint64]domain.Student, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	var rows []domain.Student
	err := r.db.WithContext(ctx).
		Where("id IN ? AND kindergarten_id = ? AND class_id = ?", ids, kindergartenID, classID).
		Find(&rows).Error
	if err != nil {
		return nil, err
	}
	for _, st := range rows {
		out[st.ID] = st
	}
	return out, nil
}

// FindGrowthMediaInClass 从成长记录选图时取来源媒体：必须同园同班且未软删。
func (r *AlbumRepo) FindGrowthMediaInClass(
	ctx context.Context,
	kindergartenID, classID, mediaID uint64,
) (*domain.GrowthMedia, error) {
	var m domain.GrowthMedia
	err := r.db.WithContext(ctx).
		Where("log_id IS NULL OR log_id = 0 OR EXISTS (SELECT 1 FROM growth_daily_logs WHERE growth_daily_logs.id = growth_media.log_id AND growth_daily_logs.kindergarten_id = growth_media.kindergarten_id AND growth_daily_logs.deleted_at IS NULL AND "+GrowthPublishedSQL+")").
		Where("id = ? AND kindergarten_id = ? AND class_id = ?", mediaID, kindergartenID, classID).
		First(&m).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, err
	}
	return &m, nil
}

// ListGrowthLogStudentsByLogIDs 批量取多条成长记录关联的幼儿（照片级关联的自动来源），
// 一次查询按 log_id 分组，避免逐张照片查一次。
func (r *AlbumRepo) ListGrowthLogStudentsByLogIDs(
	ctx context.Context,
	logIDs []uint64,
) (map[uint64][]uint64, error) {
	out := make(map[uint64][]uint64, len(logIDs))
	if len(logIDs) == 0 {
		return out, nil
	}
	type row struct {
		LogID     uint64 `gorm:"column:log_id"`
		StudentID uint64 `gorm:"column:student_id"`
	}
	var rows []row
	err := r.db.WithContext(ctx).Table("growth_log_students").
		Select("log_id, student_id").
		Where("log_id IN ? AND deleted_at IS NULL", logIDs).
		Order("id ASC").
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		out[row.LogID] = append(out[row.LogID], row.StudentID)
	}
	return out, nil
}

func insertAlbumPhotos(tx *gorm.DB, albumID uint64, photos []domain.AlbumPhoto) ([]uint64, error) {
	ids := make([]uint64, 0, len(photos))
	if len(photos) == 0 {
		return ids, nil
	}
	rows := make([]domain.AlbumPhoto, len(photos))
	for i := range photos {
		rows[i] = photos[i]
		rows[i].AlbumID = albumID
		rows[i].SortNum = i
	}
	if err := tx.Create(&rows).Error; err != nil {
		return nil, err
	}
	for i := range rows {
		ids = append(ids, rows[i].ID)
	}
	return ids, nil
}

func replaceAlbumStudents(tx *gorm.DB, albumID, kindergartenID uint64, studentIDs []uint64) error {
	if err := tx.Unscoped().Where("album_id = ?", albumID).Delete(&domain.AlbumStudent{}).Error; err != nil {
		return err
	}
	ids := dedupeIDs(studentIDs)
	if len(ids) == 0 {
		return nil
	}
	rows := make([]domain.AlbumStudent, 0, len(ids))
	for _, sid := range ids {
		rows = append(rows, domain.AlbumStudent{
			KindergartenID: kindergartenID, AlbumID: albumID, StudentID: sid,
		})
	}
	return tx.Create(&rows).Error
}

func replaceAlbumPhotoStudents(tx *gorm.DB, kindergartenID uint64, photoIDs []uint64, photoStudents [][]uint64) error {
	if len(photoIDs) == 0 {
		return nil
	}
	// 硬删后重插：唯一键 (photo_id, student_id) 下重复提交必须幂等，
	// 而软删行仍会占住唯一索引，所以这里不能走软删。
	if err := tx.Unscoped().Where("photo_id IN ?", photoIDs).Delete(&domain.AlbumPhotoStudent{}).Error; err != nil {
		return err
	}
	rows := make([]domain.AlbumPhotoStudent, 0)
	for i, pid := range photoIDs {
		if i >= len(photoStudents) {
			break
		}
		for _, sid := range dedupeIDs(photoStudents[i]) {
			rows = append(rows, domain.AlbumPhotoStudent{
				KindergartenID: kindergartenID, PhotoID: pid, StudentID: sid,
			})
		}
	}
	if len(rows) == 0 {
		return nil
	}
	return tx.Create(&rows).Error
}

func dedupeIDs(ids []uint64) []uint64 {
	if len(ids) == 0 {
		return nil
	}
	seen := make(map[uint64]bool, len(ids))
	out := make([]uint64, 0, len(ids))
	for _, id := range ids {
		if id == 0 || seen[id] {
			continue
		}
		seen[id] = true
		out = append(out, id)
	}
	return out
}
