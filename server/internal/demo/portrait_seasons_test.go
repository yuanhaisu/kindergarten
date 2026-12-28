package demo

import (
	"strings"
	"testing"
	"time"
	"unicode/utf8"
)

func TestSeasonalNoteCatalog(t *testing.T) {
	titles, bodies := map[string]bool{}, map[string]bool{}
	for group := 0; group < 6; group++ {
		for month := time.January; month <= time.December; month++ {
			note := seasonalNote(group, month)
			title, body, ok := strings.Cut(note, "\n")
			if !ok || strings.ContainsAny(body, "\r\n") || strings.TrimSpace(title) != title || strings.TrimSpace(body) != body ||
				!utf8.ValidString(note) || len(title) == 0 || utf8.RuneCountInString(title) > 14 || utf8.RuneCountInString(body) < 30 {
				t.Fatalf("invalid note for group %d month %d: %q", group, month, note)
			}
			if titles[title] || bodies[body] {
				t.Fatalf("reused title or story for group %d month %d", group, month)
			}
			titles[title], bodies[body] = true, true
			// These notes go to the entire class. The caller adds a single
			// disclosure and picks the actual date from eligible school days.
			for _, term := range []string{
				"演示", "AI", "示例", "占位", "今天", "昨天", "明天", "星期", "周末", "假期", "开学", "毕业",
				"朵朵", "小满", "米粒", "安安", "桐桐", "阿禾", "小宇", "知夏", "星野", "安宁", "一诺",
				"悦然", "嘉树", "沐阳", "清禾", "思源", "明轩", "若溪", "云舒", "果果", "乐言", "诗涵", "雨桐", "子墨", "晓晨",
			} {
				if strings.Contains(note, term) {
					t.Fatalf("unexpected %q in group %d month %d", term, group, month)
				}
			}
		}
	}
}

func TestSeasonalNoteBoundaries(t *testing.T) {
	for _, group := range []int{-1, 6, 99} {
		if seasonalNote(group, time.January) != "" {
			t.Fatalf("unexpected note for group %d", group)
		}
	}
	for _, month := range []time.Month{-1, 0, 13, 99} {
		if seasonalNote(0, month) != "" {
			t.Fatalf("unexpected note for month %d", month)
		}
	}
}
