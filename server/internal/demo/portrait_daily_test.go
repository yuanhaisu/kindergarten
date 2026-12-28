package demo

import (
	"reflect"
	"strings"
	"testing"
	"time"

	d "kindergarten-server/internal/domain"
)

func TestPortraitCalendar(t *testing.T) {
	monday := time.Date(2026, 12, 28, 0, 0, 0, 0, zone)
	arrive := monday.Add(8*time.Hour + 20*time.Minute)
	if arrivalDue(monday, arrive.Add(-time.Second)) || !arrivalDue(monday, arrive.UTC()) {
		t.Fatal("arrival cutover must use the school day in Shanghai")
	}
	off := map[string]bool{}
	for i := 0; i < 5; i++ {
		off[monday.AddDate(0, 0, i).Format(time.DateOnly)] = true
	}
	if servesMeals(monday, off) {
		t.Fatal("no service on a closed week")
	}
	delete(off, "2026-12-30")
	if !servesMeals(monday, off) {
		t.Fatal("missed open Wednesday")
	}
	var dates []time.Time
	for i := 6; i >= -5; i-- {
		dates = append(dates, monday.AddDate(0, 0, i).UTC())
	}
	want := []time.Time{monday.AddDate(0, 0, 2), monday.AddDate(0, 0, -3), monday.AddDate(0, 0, -4)}
	if got := latestTeachingDates(dates, off, 3); !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	if n := len(latestTeachingDates(dates[:7], off, 3)); n != 1 {
		t.Fatalf("new students must not receive %d days when only one qualifies", n)
	}
}

func TestPortraitWeeklyMenu(t *testing.T) {
	monday := time.Date(2026, 12, 14, 0, 0, 0, 0, zone)
	breakfasts, mains := map[string]bool{}, map[string]bool{}
	for i := 0; i < 5; i++ {
		date := monday.AddDate(0, 0, i)
		recipes := dayMenu(date)
		count := map[d.DietMealKey]int{}
		for _, recipe := range recipes {
			count[recipe.meal]++
			if recipe.dish.name == "" || len(recipe.dish.parts) == 0 {
				t.Fatal("missing recipe")
			}
			for _, ingredient := range recipe.dish.parts {
				if ingredient.category == "" || ingredient.name == "" || ingredient.grams <= 0 {
					t.Fatal("missing ingredient")
				}
			}
		}
		if count[d.DietMealBreakfast] != 1 || count[d.DietMealLunch] != 3 || count[d.DietMealAfternoonSnack] != 2 {
			t.Fatalf("missing meal %v", count)
		}
		breakfasts[recipes[0].dish.name] = true
		mains[recipes[2].dish.name] = true
		if reflect.DeepEqual(recipes, dayMenu(date.AddDate(0, 0, 7))) {
			t.Fatal("consecutive weeks repeat the same menu")
		}
	}
	if len(breakfasts) != 5 || len(mains) != 5 {
		t.Fatal("repeated breakfast or main on same week")
	}
}

func TestPortraitNotesAndCopy(t *testing.T) {
	done := map[string]bool{}
	for group, notes := range classNotes {
		for i, text := range notes {
			head, body, ok := strings.Cut(text, "\n")
			slot := noteSlot(group+1, i)
			if !ok || head == "" || body == "" || done[head] || done[body] || done[slot] {
				t.Fatal("missing or repeated class note", slot)
			}
			done[head], done[body], done[slot] = true, true, true
		}
	}
	if len(done) != 45 {
		t.Fatal("five classes need three distinct notes each")
	}
	for _, p := range portraits {
		if old, ok := previousCopy[p.key]; ok {
			if old == p.content() || !strings.Contains(p.content(), "配图为 AI 生成示意。") {
				t.Fatal("incorrect copy refresh", p.key)
			}
		}
	}
}

func TestCompleteMenu(t *testing.T) {
	monday := time.Date(2026, 12, 28, 0, 0, 0, 0, zone)
	off := map[string]bool{"2026-12-30": true}
	var rows []d.MealPlanItem
	for i := 0; i < 5; i++ {
		date := monday.AddDate(0, 0, i)
		if schoolDay(date, off) {
			for _, recipe := range dayMenu(date) {
				rows = append(rows, d.MealPlanItem{Date: date, MealKey: recipe.meal, RecipeName: recipe.dish.name, FoodName: recipe.dish.parts[0].name, Grams: 10})
			}
		}
	}
	if !completeMenu(monday, off, rows) || completeMenu(monday, nil, rows) {
		t.Fatal("open dates and closed dates must match")
	}
	if completeMenu(monday, off, rows[1:]) {
		t.Fatal("missing breakfast")
	}
	rows[1] = rows[2]
	if completeMenu(monday, off, rows) {
		t.Fatal("duplicate recipe cannot count as two lunch dishes")
	}
}
