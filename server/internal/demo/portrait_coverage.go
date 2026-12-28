package demo

import (
	"encoding/json"
	"fmt"
	"gorm.io/gorm"
	"kindergarten-server/internal/demo/portraitcast"
	d "kindergarten-server/internal/domain"
	repo "kindergarten-server/internal/repository"
	svc "kindergarten-server/internal/service"
)

// Counts describe the first page, not the entire archive. No identifiers,
// post contents or media URLs are serialized into the operator report.
type PortraitCoverage struct {
	Total, Checked, WithPosts, WithPhotos int
	Classes                               []ClassCoverage
	Core                                  []FamilyCoverage
	Gaps                                  []string
}
type ClassCoverage struct {
	Name                                  string
	Total, Checked, WithPosts, WithPhotos int
}
type FamilyCoverage struct {
	Key                        string
	Checked                    bool
	Individual, Shared, Photos int
}

func (p *PortraitCoverage) assess() {
	if p.Total != 120 || p.Checked != p.Total || len(p.Classes) != 6 || len(p.Core) != 6 {
		p.Gaps = append(p.Gaps, "请复核六班名单和主家长绑定，未核验的家庭不按零条计算。")
	}
	if p.WithPosts < p.Checked {
		p.Gaps = append(p.Gaps, fmt.Sprintf("有 %d 名幼儿的主家长看不到成长动态，请先核对缺少内容的班级。", p.Checked-p.WithPosts))
	}
	for _, f := range p.Core {
		if !f.Checked || f.Individual == 0 || f.Photos == 0 {
			p.Gaps = append(p.Gaps, "核心家庭缺少可见的个人记录或照片。请核对接收范围、单人素材和教师点名，合影须完整点名。")
			break
		}
	}
}

func inspectPortraitCoverage(tx *gorm.DB, r Roster, k uint64) (*PortraitCoverage, error) {
	p := svc.NewParentPortalService(tx, repo.NewParentRepo(tx), repo.NewUserRoleRepo(tx), repo.NewStudentRepo(tx), repo.NewClassRepo(tx), nil, nil, nil)
	ctx := tx.Statement.Context
	result := &PortraitCoverage{Gaps: []string{}}
	seen := map[uint64]bool{}
	for i, g := range r.Groups {
		var class d.Class
		if err := tx.Where("kindergarten_id=? AND id=? AND status=1", k, g.Class).Take(&class).Error; err != nil {
			return nil, err
		}
		c := ClassCoverage{Name: class.Name, Total: len(g.Students)}
		var parents []d.StudentParent
		if err := tx.Where("student_id IN ? AND is_primary=1", g.Students).Find(&parents).Error; err != nil {
			return nil, err
		}
		primary := map[uint64]uint64{}
		for _, link := range parents {
			if _, ok := primary[link.StudentID]; ok {
				primary[link.StudentID] = 0
			} else {
				primary[link.StudentID] = link.UserID
			}
		}
		for j, sid := range g.Students {
			f := FamilyCoverage{}
			if sid == 0 || seen[sid] {
				return nil, ErrGuard
			}
			seen[sid] = true
			if uid := primary[sid]; uid != 0 {
				pc, err := p.ResolveContext(ctx, uid, k, &sid)
				if err == nil && pc != nil && pc.CurrentStudent != nil && pc.CurrentStudent.ID == sid && pc.CurrentStudent.ClassID == g.Class && pc.CurrentStudent.Status == 1 {
					feed, err := p.ListGrowthFeed(ctx, pc, &sid, 0, 0, 1, 20)
					if err != nil {
						return nil, err
					}
					f, err = measureFeed(feed["list"])
					if err != nil {
						return nil, err
					}
					c.Checked++
					if f.Shared+f.Individual > 0 {
						c.WithPosts++
					}
					if f.Photos > 0 {
						c.WithPhotos++
					}
				}
			}
			if i == 0 && j < 6 {
				f.Key = fmt.Sprintf("K%d", j+1)
				result.Core = append(result.Core, f)
			}
		}
		result.Classes = append(result.Classes, c)
		result.Total += c.Total
		result.Checked += c.Checked
		result.WithPosts += c.WithPosts
		result.WithPhotos += c.WithPhotos
	}
	result.assess()
	return result, nil
}

// Read only the public parent response shape, never the raw media table.
func measureFeed(list any) (FamilyCoverage, error) {
	var rows []struct {
		Scope string
		Media []struct {
			ID       uint64
			FileType string `json:"file_type"`
			FileURL  string `json:"file_url"`
			ThumbURL string `json:"thumb_url"`
		}
	}
	raw, err := json.Marshal(list)
	if err != nil {
		return FamilyCoverage{}, err
	}
	if len(raw) == 0 || raw[0] != '[' {
		return FamilyCoverage{}, ErrGuard
	}
	if err = json.Unmarshal(raw, &rows); err != nil {
		return FamilyCoverage{}, err
	}
	f := FamilyCoverage{Checked: true}
	images := map[uint64]bool{}
	for _, row := range rows {
		switch row.Scope {
		case "individual":
			f.Individual++
		case "class":
			f.Shared++
		default:
			return FamilyCoverage{}, ErrGuard
		}
		for _, m := range row.Media {
			if m.ID != 0 && m.FileType == "image" && m.FileURL != "" && portraitcast.AllowFamilyImage(m.FileURL, m.ThumbURL) {
				images[m.ID] = true
			}
		}
	}
	f.Photos = len(images)
	return f, nil
}
