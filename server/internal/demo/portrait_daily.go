package demo

import (
	"errors"
	"time"

	"gorm.io/gorm"

	d "kindergarten-server/internal/domain"
	repo "kindergarten-server/internal/repository"
	svc "kindergarten-server/internal/service"
)

const yearGuidance = "学年、班级或供餐对象已变更，请暂停准备，保留当前实例并在独立环境重新建园"

// Do not silently graduate children, rebind families or reuse a previous
// year's meal plan when a long-lived demo outlasts its original cohort.
func portraitYearReady(tx *gorm.DB, r Roster, k uint64, day time.Time) (bool, error) {
	var ay d.AcademicYear
	err := tx.Where("id=? AND kindergarten_id=? AND is_current=1", r.Year, k).Take(&ay).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	first, e1 := time.ParseInLocation(time.DateOnly, ay.SemesterFallStart, zone)
	last, e2 := time.ParseInLocation(time.DateOnly, ay.SemesterSpringEnd, zone)
	if e1 != nil || e2 != nil || day.Before(first) || day.After(last) {
		return false, nil
	}
	ids := make([]uint64, 0, len(r.Groups))
	for _, g := range r.Groups {
		ids = append(ids, g.Class)
	}
	var n int64
	err = tx.Model(&d.Class{}).
		Joins("JOIN diet_group_object_classes dc ON dc.class_id=classes.id AND dc.kindergarten_id=classes.kindergarten_id AND dc.deleted_at IS NULL").
		Joins("JOIN diet_group_objects dg ON dg.id=dc.group_object_id AND dg.kindergarten_id=dc.kindergarten_id AND dg.deleted_at IS NULL").
		Where("classes.id IN ? AND classes.kindergarten_id=? AND classes.academic_year=? AND classes.status=1 AND dg.id=? AND dg.academic_year_id=?", ids, k, ay.Year, r.Diet, ay.ID).
		Distinct("classes.id").Count(&n).Error
	return int(n) == len(ids), err
}

// Arrival times are 08:00–08:19 in each class of twenty. Waiting until
// the whole batch is due prevents an early prepare from fabricating arrivals
// before school and consuming the entire day's slot.
func arrivalDue(day, now time.Time) bool {
	return !now.Before(day.Add(8*time.Hour + 20*time.Minute))
}

func servesMeals(monday time.Time, off map[string]bool) bool {
	for i := 0; i < 5; i++ {
		if schoolDay(monday.AddDate(0, 0, i), off) {
			return true
		}
	}
	return false
}

type menuPart struct {
	name, category string
	grams          float64
}
type menuDish struct {
	name  string
	parts []menuPart
}

// Synthetic portions illustrate the plan editor only. Never invent nutrition
// analysis values for a recipe or pass these fixtures off as a clinical menu.
func dayMenu(day time.Time) []struct {
	meal d.DietMealKey
	dish menuDish
} {
	const grain, veg, egg, milk = "谷类及制品", "蔬菜类及制品", "蛋类及制品", "乳类及制品"
	breakfasts := [...]menuDish{
		{"南瓜小米粥", []menuPart{{"小米", grain, 25}, {"南瓜", veg, 30}}},
		{"牛奶燕麦粥", []menuPart{{"燕麦", grain, 25}, {"牛奶", milk, 120}}},
		{"番茄鸡蛋面", []menuPart{{"面条", grain, 30}, {"番茄", veg, 25}, {"鸡蛋", egg, 20}}},
		{"玉米小馒头", []menuPart{{"面粉", grain, 30}, {"玉米粉", grain, 10}}},
		{"青菜瘦肉粥", []menuPart{{"大米", grain, 25}, {"小白菜", veg, 20}, {"瘦肉", "畜肉类及制品", 20}}},
	}
	mains := [...]menuDish{
		{"胡萝卜鸡丁", []menuPart{{"鸡肉", "禽肉类及制品", 40}, {"胡萝卜", veg, 30}}},
		{"番茄炒蛋", []menuPart{{"番茄", veg, 60}, {"鸡蛋", egg, 45}}},
		{"肉末蒸豆腐", []menuPart{{"瘦肉", "畜肉类及制品", 25}, {"豆腐", "干豆类及制品", 60}}},
		{"土豆炖牛肉", []menuPart{{"牛肉", "畜肉类及制品", 40}, {"土豆", "薯类、淀粉及制品", 35}}},
		{"南瓜蒸鸡肉", []menuPart{{"鸡肉", "禽肉类及制品", 40}, {"南瓜", veg, 35}}},
	}
	sides := [...]string{"小白菜", "西兰花", "油麦菜", "娃娃菜", "上海青"}
	fruits := [4][5]string{
		{"橙子", "苹果", "香蕉", "梨", "火龙果"},
		{"草莓", "苹果", "香蕉", "梨", "火龙果"},
		{"西瓜", "水蜜桃", "香蕉", "哈密瓜", "火龙果"},
		{"苹果", "梨", "香蕉", "橙子", "柚子"},
	}
	_, week := day.ISOWeek()
	i := (week + int(day.Weekday())) % 5
	side := sides[(2*week+int(day.Weekday()))%5]
	fruit := fruits[int(day.Month())%12/3][i]
	return []struct {
		meal d.DietMealKey
		dish menuDish
	}{
		{d.DietMealBreakfast, breakfasts[i]},
		{d.DietMealLunch, menuDish{"米饭", []menuPart{{"大米", grain, 50}}}},
		{d.DietMealLunch, mains[i]},
		{d.DietMealLunch, menuDish{"清炒" + side, []menuPart{{side, veg, 55}}}},
		{d.DietMealAfternoonSnack, menuDish{fruit + "果盘", []menuPart{{fruit, "水果类及制品", 70}}}},
		{d.DietMealAfternoonSnack, menuDish{"原味酸奶", []menuPart{{"酸奶", milk, 80}}}},
	}
}

func savePortraitMenu(tx *gorm.DB, plans *svc.DietPlanService, k, planID uint64, monday time.Time, off map[string]bool) error {
	ctx := tx.Statement.Context
	foods := svc.NewDietFoodService(repo.NewDietFoodRepo(tx), repo.NewDietRecipeRepo(tx))
	ids := map[string]uint64{}
	var items []svc.DietPlanItemInput
	for i := 0; i < 5; i++ {
		date := monday.AddDate(0, 0, i)
		if !schoolDay(date, off) {
			continue
		}
		for _, menu := range dayMenu(date) {
			for _, ingredient := range menu.dish.parts {
				if ids[ingredient.name] == 0 {
					var food d.Food
					err := tx.Where("kindergarten_id=? AND name=?", k, ingredient.name).First(&food).Error
					if errors.Is(err, gorm.ErrRecordNotFound) {
						var leaf d.FoodCategory
						root := tx.Model(&d.FoodCategory{}).Select("id").Where("name=? AND level=1", ingredient.category)
						if err := tx.Where("parent_id IN (?) AND level=2 AND name='其他'", root).First(&leaf).Error; err != nil {
							return err
						}
						edible := 100.0
						newFood, err := foods.CreateFood(ctx, k, svc.DietFoodInput{Name: &ingredient.name, CategoryID: &leaf.ID, EdiblePercent: &edible})
						if err != nil {
							return err
						}
						food.ID = newFood.ID
					} else if err != nil {
						return err
					}
					ids[ingredient.name] = food.ID
				}
				items = append(items, svc.DietPlanItemInput{Date: date.Format(time.DateOnly), MealKey: menu.meal, RecipeName: menu.dish.name, FoodID: ids[ingredient.name], Grams: ingredient.grams})
			}
		}
	}
	_, err := plans.SavePlan(ctx, k, planID, svc.DietPlanSaveInput{Items: items})
	return err
}

// Only the registered plan for this academic year and serving group counts.
// Never mark an unrelated plan, a partial lunch, or an off-day as ready.
func portraitMenuReady(tx *gorm.DB, r Roster, k uint64, monday time.Time, off map[string]bool) (bool, error) {
	slot := tx.Table("demo_items").Select("record_id").Where("school=? AND slot=?", k, "meal/"+monday.Format(time.DateOnly))
	plan := tx.Model(&d.MealPlan{}).Select("id").
		Where("id IN (?) AND kindergarten_id=? AND academic_year_id=? AND group_object_id=? AND start_date=? AND end_date=?", slot, k, r.Year, r.Diet, monday, monday.AddDate(0, 0, 6))
	var rows []d.MealPlanItem
	if err := tx.Select("date,meal_key,recipe_name,food_name,grams").Where("kindergarten_id=? AND plan_id IN (?)", k, plan).Find(&rows).Error; err != nil {
		return false, err
	}
	return completeMenu(monday, off, rows), nil
}

func completeMenu(monday time.Time, off map[string]bool, rows []d.MealPlanItem) bool {
	type dish struct {
		date string
		meal d.DietMealKey
		name string
	}
	dishes := map[dish]bool{}
	for _, row := range rows {
		date := row.Date.In(zone)
		if date.Before(monday) || date.After(monday.AddDate(0, 0, 4)) || !schoolDay(date, off) || row.Grams <= 0 || row.RecipeName == "" || row.FoodName == "" {
			return false
		}
		dishes[dish{date.Format(time.DateOnly), row.MealKey, row.RecipeName}] = true
	}
	for i := 0; i < 5; i++ {
		date := monday.AddDate(0, 0, i)
		if !schoolDay(date, off) {
			continue
		}
		count := map[d.DietMealKey]int{}
		for key := range dishes {
			if key.date == date.Format(time.DateOnly) {
				count[key.meal]++
			}
		}
		if count[d.DietMealBreakfast] < 1 || count[d.DietMealLunch] < 3 || count[d.DietMealAfternoonSnack] < 2 {
			return false
		}
	}
	return true
}
