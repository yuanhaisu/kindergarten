package demo

import (
	"encoding/json"
	"errors"
	"fmt"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"
	d "kindergarten-server/internal/domain"
	repo "kindergarten-server/internal/repository"
	svc "kindergarten-server/internal/service"
	"net/url"
	"time"
)

// Initialize is CLI-only. A second enrollment cannot change the operator or any identity.
func Initialize(db *gorm.DB, template, base, adminPass, principalPass string) error {
	u, err := url.Parse(base)
	if err != nil || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || u.Path != "" || (u.Scheme != "https" && !(u.Scheme == "http" && u.Hostname() == "127.0.0.1")) {
		return errors.New("需要独立演示 API 地址")
	}
	classes, size := 6, 20
	if template == "link" {
		classes, size = 2, 5
	} else if template != "standard" {
		return ErrGuard
	}
	if len(adminPass) < 12 || len(principalPass) < 12 || adminPass == principalPass {
		return errors.New("请提供两个不同的至少 12 位初始口令")
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(adminPass), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	return db.Transaction(func(tx *gorm.DB) error {
		w, err := guard(tx)
		if err != nil {
			return err
		}
		if w.School != 0 {
			var old Roster
			if w.Template == template && json.Unmarshal([]byte(w.Roster), &old) == nil && old.Base == base {
				return nil
			}
			return ErrGuard
		}
		for _, model := range []any{&d.User{}, &d.Kindergarten{}, &d.PlatformAdmin{}} {
			var count int64
			if err = tx.Unscoped().Model(model).Count(&count).Error; err != nil {
				return err
			}
			if count > 0 {
				return ErrGuard
			}
		}
		op := d.PlatformAdmin{Username: "demo_ops", Name: "演示管理员", PasswordHash: string(hash)}
		if err = tx.Create(&op).Error; err != nil {
			return err
		}
		kg := repo.NewKindergartenRepo(tx)
		platform := svc.NewPlatformService(tx, repo.NewPlatformAdminRepo(tx), kg, repo.NewEntitlementRepo(tx), repo.NewOrderRepo(tx), repo.NewUserRepo(tx), repo.NewUserRoleRepo(tx), repo.NewAdminRepo(tx), repo.NewPaymentRepo(tx), repo.NewCommissionRepo(tx), repo.NewDistributorRepo(tx), repo.NewPlatformLogRepo(tx), nil, nil, svc.NewKindergartenEntryService(kg), nil, nil, nil, nil, 0, 0)
		school, err := platform.Onboard(tx.Statement.Context, svc.OnboardRequest{Name: "阳光幼儿园", Principal: "赵晴", Phone: "13900001000", Address: "星河路 18 号（虚构）", AdminPassword: principalPass}, "demo_ops", "127.0.0.1")
		if err != nil {
			return err
		}
		k := school.KindergartenID
		r := Roster{Operator: op.ID, Base: base}
		if err = tx.Model(&d.Entitlement{}).Where("kindergarten_id=? AND source=?", k, d.EntitlementSourceTrial).Updates(map[string]any{"source": d.EntitlementSourceGift, "expires_at": time.Now().AddDate(1, 0, 0)}).Error; err != nil {
			return err
		}
		now := time.Now().In(zone)
		year := now.Year()
		if now.Month() < 9 {
			year--
		}
		ay := d.AcademicYear{KindergartenID: k, Year: fmt.Sprintf("%d-%d", year, year+1), SemesterFallStart: fmt.Sprintf("%d-09-01", year), SemesterFallEnd: fmt.Sprintf("%d-01-31", year+1), SemesterSpringStart: fmt.Sprintf("%d-02-01", year+1), SemesterSpringEnd: fmt.Sprintf("%d-08-31", year+1), IsCurrent: true}
		if err = tx.Create(&ay).Error; err != nil {
			return err
		}
		diet := d.DietGroupObject{KindergartenID: k, AcademicYearID: ay.ID, Name: "全园日托", CareType: d.DietCareTypeDayCare, FoodInputType: d.DietFoodInputTypeMarketWeight, RatioMode: d.DietRatioModeStandard}
		if err = tx.Create(&diet).Error; err != nil {
			return err
		}
		r.Year, r.Diet = ay.ID, diet.ID
		for idx, meal := range []d.DietMealKey{d.DietMealBreakfast, d.DietMealLunch, d.DietMealAfternoonSnack} {
			if err = tx.Create(&d.DietGroupObjectMeal{KindergartenID: k, GroupObjectID: diet.ID, MealKey: meal, Enabled: true, Name: []string{"早餐", "午餐", "午点"}[idx], Time: []string{"08:30", "11:30", "14:30"}[idx], Sort: idx + 1, EnergyPercent: []float64{25, 35, 10}[idx]}).Error; err != nil {
				return err
			}
		}
		staff := []string{"林晓", "陈悦", "王兰", "周蕾", "杨柳", "赵静", "苏晴", "李可", "张秋", "吴月", "白雪", "刘晨", "安然", "钱颖", "叶欣", "黄婉", "徐乐", "孙宁"}
		names := []string{"小满", "小宇", "知夏", "星野", "安宁", "一诺", "悦然", "嘉树", "沐阳", "清禾", "思源", "明轩", "若溪", "云舒", "果果", "乐言", "诗涵", "雨桐", "子墨", "晓晨"}
		surnames := []rune("林周许陈李郑黄吴张苏白杨徐孙王钱赵叶江沈")
		for i := 0; i < classes; i++ {
			c := d.Class{KindergartenID: k, Name: []string{"中一班", "小一班", "大一班", "中二班", "小二班", "大二班"}[i], Grade: []string{"中班", "小班", "大班"}[i%3], Capacity: 30, AcademicYear: ay.Year}
			if err = tx.Create(&c).Error; err != nil {
				return err
			}
			if err = tx.Create(&d.DietGroupObjectClass{KindergartenID: k, GroupObjectID: diet.ID, ClassID: c.ID}).Error; err != nil {
				return err
			}
			g := Group{Class: c.ID}
			for j, title := range []d.TeacherTitle{d.TeacherTitleHead, d.TeacherTitleAssistant, d.TeacherTitleNursery} {
				n := 3*i + j
				teacher := d.User{Nickname: staff[n], Phone: fmt.Sprintf("13900002%03d", n), Avatar: asset(base, n+1)}
				if err = tx.Create(&teacher).Error; err != nil {
					return err
				}
				if j == 0 {
					g.Teacher = teacher.ID
				}
				for _, row := range []any{&d.TeacherProfile{KindergartenID: k, UserID: teacher.ID, RealName: staff[n], JoinDate: now.AddDate(-2, 0, 0)}, &d.ClassTeacher{ClassID: c.ID, UserID: teacher.ID, Title: title}, &d.UserRole{Role: "teacher", KindergartenID: &k, UserID: teacher.ID, ClassID: &c.ID, Title: string(title)}} {
					if err = tx.Create(row).Error; err != nil {
						return err
					}
				}
			}
			for j := 0; j < size; j++ {
				n := i*size + j
				name := string(surnames[(j+i*3)%20]) + names[j]
				age := []int{4, 3, 5}[i%3]
				child := d.Student{KindergartenID: k, ClassID: c.ID, StudentNo: fmt.Sprintf("SUN-%04d", n+1), Name: name, Gender: int8(n%2 + 1), Birthday: time.Date(year-age, time.August, 25-j, 0, 0, 0, 0, zone), EnrollDate: time.Date(year-age+3, time.September, 1, 0, 0, 0, 0, zone), Avatar: asset(base, 21+n)}
				if err = tx.Create(&child).Error; err != nil {
					return err
				}
				g.Students = append(g.Students, child.ID)
				for p := 0; p <= n%2; p++ {
					user := d.User{Nickname: name + []string{"妈妈", "爸爸"}[p], Phone: fmt.Sprintf("13900003%03d", 2*n+p), Avatar: asset(base, 150+2*n+p)}
					if err = tx.Create(&user).Error; err != nil {
						return err
					}
					if n == 0 {
						r.Parent = user.ID
					}
					if p == 0 {
						approved := now.AddDate(0, -2, 0)
						a := d.PickupAuthorization{StudentID: child.ID, UserID: &user.ID, CreatorID: user.ID, Name: user.Nickname, Relation: "mother", Phone: user.Phone, Status: 1, ReviewStatus: 1, AuditedAt: &approved, AllowPickup: true, AllowViewRecord: true, AllowViewStatus: true, AllowGrowthView: true}
						a.CreatedAt = approved
						if err = tx.Create(&a).Error; err != nil {
							return err
						}
					}
					for _, row := range []any{&d.ParentProfile{UserID: user.ID, KindergartenID: k, RealName: user.Nickname}, &d.UserRole{UserID: user.ID, Role: "parent", KindergartenID: &k}, &d.StudentParent{UserID: user.ID, StudentID: child.ID, Relation: []d.ParentRelation{d.RelationMother, d.RelationFather}[p], IsPrimary: p == 0}} {
						if err = tx.Create(row).Error; err != nil {
							return err
						}
					}
				}
			}
			r.Groups = append(r.Groups, g)
		}
		data, err := json.Marshal(r)
		if err != nil {
			return err
		}
		return tx.Table("demo_workspace").Where("id=1").Updates(map[string]any{"school": k, "roster": string(data), "template": template}).Error
	})
}
func asset(base string, i int) string { return fmt.Sprintf("%s/demo-art/%d.png", base, i) }
