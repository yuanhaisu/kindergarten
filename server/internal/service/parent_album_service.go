package service

import (
	"context"
	"strings"
	"time"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

// ParentAlbumScope 家长端班级相册的可见范围。
type ParentAlbumScope string

const (
	// ParentAlbumScopeMine 只返回包含当前孩子的照片，是 Phase 1 的默认行为。
	ParentAlbumScopeMine ParentAlbumScope = "mine"
	// ParentAlbumScopeAll 全班视图：不做我的孩子过滤。G1 起班内共享常开，
	// 旧园所开关与家长 opt-out 不再限制家长端可见性。
	ParentAlbumScopeAll ParentAlbumScope = "all"
)

// ParseParentAlbumScope 解析 query 中的 scope：缺省（含空白）为 mine，只接受 mine|all。
// 其它值返回 false 由 handler 回 422——把拼错的 scope 静默当 mine 会让端上以为
// 已切到全班视图，实际看到的还是自己的照片。
func ParseParentAlbumScope(raw string) (ParentAlbumScope, bool) {
	switch strings.TrimSpace(raw) {
	case "", string(ParentAlbumScopeMine):
		return ParentAlbumScopeMine, true
	case string(ParentAlbumScopeAll):
		return ParentAlbumScopeAll, true
	default:
		return "", false
	}
}

// parentAlbumScopeArg 解析可选 scope 参数：不传按 Phase 1 的 mine，
// 保留既有调用点（3 参详情 / 4 参列表）不改；非法值返回 ErrParentInvalidParams。
func parentAlbumScopeArg(args []ParentAlbumScope) (ParentAlbumScope, error) {
	if len(args) > 1 {
		return "", ErrParentInvalidParams
	}
	scope := ParentAlbumScopeMine
	if len(args) == 1 {
		scope = args[0]
		if scope == "" {
			scope = ParentAlbumScopeMine
		}
	}
	if scope != ParentAlbumScopeMine && scope != ParentAlbumScopeAll {
		return "", ErrParentInvalidParams
	}
	return scope, nil
}

// albumRepo 与老师端同一做法：AlbumRepo 只是 db 的薄封装，按调用构造，
// 不改 ParentPortalService 的构造签名（wire_gen 与既有测试调用点都按现签名）。
func (s *ParentPortalService) albumRepo() *repository.AlbumRepo {
	return repository.NewAlbumRepo(s.db)
}

// 学生状态取值与 domain.Student.Status 注释一致：
// 0 待入学 / 1 在读 / 2 毕业 / 3 退学（含转园）。
const (
	parentStudentStatusGraduated int8 = 2
	parentStudentStatusLeft      int8 = 3
)

// parentAlbumRetentionWindow 毕业后保留只读访问的窗口（design D8）。
const parentAlbumRetentionWindow = 90 * 24 * time.Hour

// parentAlbumAccessAllowed 判断当前孩子此刻能否访问班级相册。
//
// 毕业按 status_changed_at 起算 90 天；历史毕业/退学没有时间戳的按已过期处理，
// 不用 updated_at 猜（design D2/D8）。退学/转园立即失去访问。
func parentAlbumAccessAllowed(st *domain.Student, now time.Time) bool {
	if st == nil {
		return false
	}
	switch st.Status {
	case parentStudentStatusGraduated:
		if st.StatusChangedAt == nil {
			return false
		}
		return now.Sub(*st.StatusChangedAt) <= parentAlbumRetentionWindow
	case parentStudentStatusLeft:
		return false
	default:
		return true
	}
}

// ListClassAlbums 家长端班级相册列表：当前班级 + 明确关联当前孩子的历史班级相册。
//
// scope 缺省 mine；all 用于当前班级的全班视图，历史班级仍按当前孩子过滤。G1 起两种 scope 都不再
// 应用家长 opt-out，classwide_enabled 恒为 true 仅供旧客户端兼容。
//
// 列表只给相册元信息 + visible_photo_count + cover_urls + classwide_enabled，不返回全量照片。
// 查询次数固定（Count / 相册 / 照片 / 照片级关联 / 相册级参与者），与相册数量无关。
func (s *ParentPortalService) ListClassAlbums(
	ctx context.Context,
	pc *ParentPortalContext,
	page, pageSize int,
	scopeArgs ...ParentAlbumScope,
) (map[string]any, error) {
	if pc == nil || pc.CurrentStudent == nil {
		return nil, ErrParentForbidden
	}
	scope, err := parentAlbumScopeArg(scopeArgs)
	if err != nil {
		return nil, err
	}
	if err := s.requireAlbumReadAccess(ctx, pc.KindergartenID); err != nil {
		return nil, err
	}
	q := parseTeacherPortalPage(page, pageSize)
	if q.PageSize > teacherAlbumPageSizeMax {
		q.PageSize = teacherAlbumPageSizeMax
	}
	// 留窗外与班级缺失都返回空列表：没有可访问的班级或资源关联就没有相册。
	if pc.CurrentStudent.ClassID == 0 || !parentAlbumAccessAllowed(pc.CurrentStudent, time.Now()) {
		return parentAlbumEmptyPage(q.Page, q.PageSize), nil
	}

	repo := s.albumRepo()
	albums, total, err := repo.ListForStudent(ctx, pc.KindergartenID, pc.CurrentStudent.ClassID,
		pc.CurrentStudent.ID, q.Offset(), q.PageSize)
	if err != nil {
		return nil, err
	}

	albumIDs := make([]uint64, 0, len(albums))
	for i := range albums {
		albumIDs = append(albumIDs, albums[i].ID)
	}
	photosByAlbum, linksByPhoto, participantsByAlbum, err :=
		s.parentAlbumPhotoSources(ctx, albumIDs)
	if err != nil {
		return nil, err
	}

	list := make([]map[string]any, 0, len(albums))
	for i := range albums {
		album := &albums[i]
		var visible []domain.AlbumPhoto
		if scope == ParentAlbumScopeAll && album.ClassID == pc.CurrentStudent.ClassID {
			visible = photosByAlbum[album.ID]
		} else {
			visible = parentVisibleAlbumPhotos(
				photosByAlbum[album.ID], linksByPhoto, participantsByAlbum[album.ID],
				pc.CurrentStudent.ID)
		}
		item := parentAlbumListItem(album)
		item["visible_photo_count"] = len(visible)
		item["cover_urls"] = parentAlbumCoverURLs(visible)
		list = append(list, item)
	}
	return map[string]any{
		"list": list, "total": total, "page": q.Page, "page_size": q.PageSize,
		"classwide_enabled": true,
	}, nil
}

// GetClassAlbum 家长端班级相册详情：只返回可见照片，顺序仍按 sort_num、id。
// 草稿/下架/软删与跨园、未关联其它班级、留存过期一律 ErrParentNotFound（404）。
// 转班后旧班级相册按相册级/照片级参与关联继续可见。
func (s *ParentPortalService) GetClassAlbum(
	ctx context.Context,
	pc *ParentPortalContext,
	id uint64,
	scopeArgs ...ParentAlbumScope,
) (map[string]any, error) {
	if pc == nil || pc.CurrentStudent == nil {
		return nil, ErrParentForbidden
	}
	scope, err := parentAlbumScopeArg(scopeArgs)
	if err != nil {
		return nil, err
	}
	if err := s.requireAlbumReadAccess(ctx, pc.KindergartenID); err != nil {
		return nil, err
	}
	if pc.CurrentStudent.ClassID == 0 || !parentAlbumAccessAllowed(pc.CurrentStudent, time.Now()) {
		return nil, ErrParentNotFound
	}

	repo := s.albumRepo()
	album, err := repo.FindByIDForStudent(ctx, pc.KindergartenID, pc.CurrentStudent.ClassID,
		pc.CurrentStudent.ID, id)
	if err != nil {
		return nil, err
	}
	if album == nil {
		return nil, ErrParentNotFound
	}

	photos, err := repo.ListPhotos(ctx, album.ID)
	if err != nil {
		return nil, err
	}
	photoIDs := make([]uint64, 0, len(photos))
	for _, p := range photos {
		photoIDs = append(photoIDs, p.ID)
	}
	linksByPhoto, err := repo.ListPhotoStudentIDsByPhotoIDs(ctx, photoIDs)
	if err != nil {
		return nil, err
	}
	participantsByAlbum, err := repo.ListAlbumStudentIDsByAlbumIDs(ctx, []uint64{album.ID})
	if err != nil {
		return nil, err
	}
	participants := participantsByAlbum[album.ID]

	var visible []domain.AlbumPhoto
	if scope == ParentAlbumScopeAll && album.ClassID == pc.CurrentStudent.ClassID {
		visible = photos
	} else {
		visible = parentVisibleAlbumPhotos(photos, linksByPhoto, participants, pc.CurrentStudent.ID)
	}
	out := parentAlbumListItem(album)
	out["visible_photo_count"] = len(visible)
	out["photos"] = parentAlbumPhotoList(visible)
	// 成功返回详情才计一次查看：404/无权限路径不产生事件。
	// 字段只有 ID 与可见张数，不记录手机号/openid（design D10）。
	LogAlbumParentView(ctx, AlbumParentViewEvent{
		KindergartenID:    pc.KindergartenID,
		ClassID:           album.ClassID,
		AlbumID:           album.ID,
		StudentID:         pc.CurrentStudent.ID,
		VisiblePhotoCount: len(visible),
	})
	return out, nil
}

// requireAlbumReadAccess 是直接班级相册接口的防御纵深：即使绕过路由门禁，
// 服务层仍按 album 读授权失败关闭；到期只读决策由 ModuleAuthorizer 放行。
func (s *ParentPortalService) requireAlbumReadAccess(ctx context.Context, kindergartenID uint64) error {
	if s.entitlements == nil {
		return ErrParentForbidden
	}
	decision, err := s.entitlements.Decide(ctx, kindergartenID, "album", false)
	if err != nil {
		return err
	}
	if !decision.Allowed {
		return ErrParentForbidden
	}
	return nil
}

// parentAlbumPhotoSources 一次取齐整页相册的可见性判断输入（3 条批量查询）。
func (s *ParentPortalService) parentAlbumPhotoSources(
	ctx context.Context,
	albumIDs []uint64,
) (
	map[uint64][]domain.AlbumPhoto,
	map[uint64][]uint64,
	map[uint64][]uint64,
	error,
) {
	emptyPhotos := map[uint64][]domain.AlbumPhoto{}
	emptyLinks := map[uint64][]uint64{}
	emptyParticipants := map[uint64][]uint64{}
	if len(albumIDs) == 0 {
		return emptyPhotos, emptyLinks, emptyParticipants, nil
	}

	repo := s.albumRepo()
	photosByAlbum, err := repo.ListPhotosByAlbumIDs(ctx, albumIDs)
	if err != nil {
		return nil, nil, nil, err
	}
	photoIDs := make([]uint64, 0)
	for _, photos := range photosByAlbum {
		for _, p := range photos {
			photoIDs = append(photoIDs, p.ID)
		}
	}
	linksByPhoto, err := repo.ListPhotoStudentIDsByPhotoIDs(ctx, photoIDs)
	if err != nil {
		return nil, nil, nil, err
	}
	participantsByAlbum, err := repo.ListAlbumStudentIDsByAlbumIDs(ctx, albumIDs)
	if err != nil {
		return nil, nil, nil, err
	}
	return photosByAlbum, linksByPhoto, participantsByAlbum, nil
}

// listClassAlbumMediaForStudent 把包含当前孩子的班级相册照片并入成长相册。
// 只取 mine 口径，转班后旧班级相册仍按资源关联进入；ranges 为需要读取的日期区间并集。
func (s *ParentPortalService) listClassAlbumMediaForStudent(
	ctx context.Context,
	pc *ParentPortalContext,
	ranges [][2]time.Time,
) ([]albumMediaRow, error) {
	albums, err := s.albumRepo().ListAllForStudent(ctx, pc.KindergartenID, pc.CurrentStudent.ClassID, pc.CurrentStudent.ID)
	if err != nil {
		return nil, err
	}
	albumIDs := make([]uint64, 0, len(albums))
	for i := range albums {
		if albumDateInRanges(albums[i].AlbumDate, ranges) {
			albumIDs = append(albumIDs, albums[i].ID)
		}
	}
	photosByAlbum, linksByPhoto, participantsByAlbum, err := s.parentAlbumPhotoSources(ctx, albumIDs)
	if err != nil {
		return nil, err
	}
	rows := make([]albumMediaRow, 0)
	for i := range albums {
		album := &albums[i]
		if !albumDateInRanges(album.AlbumDate, ranges) {
			continue
		}
		visible := parentVisibleAlbumPhotos(
			photosByAlbum[album.ID], linksByPhoto, participantsByAlbum[album.ID], pc.CurrentStudent.ID)
		for _, photo := range visible {
			rows = append(rows, albumMediaRow{
				ID: photo.ID, FileURL: photo.FileURL, ThumbURL: photo.ThumbURL,
				FileType: "image", AlbumID: album.ID, Source: "class_album", LogDate: album.AlbumDate,
			})
		}
	}
	return rows, nil
}

func albumDateInRanges(day time.Time, ranges [][2]time.Time) bool {
	if len(ranges) == 0 {
		return true
	}
	for _, span := range ranges {
		if !day.Before(span[0]) && day.Before(span[1]) {
			return true
		}
	}
	return false
}

// parentVisibleAlbumPhotos 按「我的孩子」过滤照片：
//  1. 照片有逐张幼儿关联时，当前孩子必须在其中；没有逐张关联时按相册级参与者兜底；
//  2. G1 起班内共享常开，不再应用家长 opt-out。
//
// 输入照片已按 sort_num、id 排序，过滤只做删减，不改变相对顺序。
func parentVisibleAlbumPhotos(
	photos []domain.AlbumPhoto,
	linksByPhoto map[uint64][]uint64,
	participants []uint64,
	currentChildID uint64,
) []domain.AlbumPhoto {
	out := make([]domain.AlbumPhoto, 0, len(photos))
	for _, p := range photos {
		effective := linksByPhoto[p.ID]
		if len(effective) == 0 {
			effective = participants
		}
		if parentAlbumContainsID(effective, currentChildID) {
			out = append(out, p)
		}
	}
	return out
}

func parentAlbumContainsID(ids []uint64, id uint64) bool {
	for _, v := range ids {
		if v == id {
			return true
		}
	}
	return false
}

// parentAlbumListItem 家长端相册元信息。复用老师端字段语义（title/category/
// category_label/album_date/photo_count），不暴露 status/published_by 等运营字段。
func parentAlbumListItem(a *domain.Album) map[string]any {
	return map[string]any{
		"id":             a.ID,
		"title":          a.Title,
		"category":       string(a.Category),
		"category_label": teacherAlbumCategoryLabel(a.Category),
		"album_date":     teacherAlbumDateString(a.AlbumDate),
		"photo_count":    a.PhotoCount,
	}
}

// parentAlbumPhotoList 只暴露家长渲染所需字段：不返回照片关联的其他幼儿，
// 否则等于把班里其他孩子的身份信息发给每一位家长。
func parentAlbumPhotoList(photos []domain.AlbumPhoto) []map[string]any {
	out := make([]map[string]any, 0, len(photos))
	for _, p := range photos {
		out = append(out, map[string]any{
			"id":        p.ID,
			"file_url":  p.FileURL,
			"thumb_url": p.ThumbURL,
			"width":     p.Width,
			"height":    p.Height,
		})
	}
	return out
}

// parentAlbumCoverURLs 封面只取可见照片的前 3 张，避免列表泄露不可见照片。
func parentAlbumCoverURLs(visible []domain.AlbumPhoto) []string {
	n := len(visible)
	if n > teacherAlbumCoverMax {
		n = teacherAlbumCoverMax
	}
	urls := make([]string, 0, n)
	for i := 0; i < n; i++ {
		urls = append(urls, visible[i].FileURL)
	}
	return urls
}

func parentAlbumEmptyPage(page, pageSize int) map[string]any {
	return map[string]any{
		"list":              []map[string]any{},
		"total":             int64(0),
		"page":              page,
		"page_size":         pageSize,
		"classwide_enabled": true,
	}
}
