package portraitcast

import "testing"

func TestFamilyImage(t *testing.T) {
	for _, origin := range []string{Origin, LegacyOrigin} {
		url := func(s string) string { return origin + Path + s + ".jpg" }
		for _, key := range []string{"D01", "D03", "D04", "D05", "D06", "D07", "D08", "D09", "D13"} {
			if !AllowFamilyImage(url(key), url(key)) {
				t.Errorf("lost solo child %s", key)
			}
		}
		for _, key := range []string{"D02", "D10", "D11", "D12", "D00", "D14", "P1", "T3", "K6"} {
			if AllowFamilyImage(url(key), url(key)) || AllowFamilyImage(url(key), url("D01")) || AllowFamilyImage(url("D04"), url(key)) {
				t.Errorf("unexpected family picture %s", key)
			}
		}
		for _, invalid := range []string{url("D01") + "?v=2", url("D01") + "#other", Path + "D04.jpg", "https://example.invalid" + Path + "D01.jpg", url("d04"), url("../D04")} {
			if AllowFamilyImage(invalid, invalid) {
				t.Error("not a reviewed file")
			}
		}
		if AllowFamilyImage(url("D01"), "") || AllowFamilyImage(url("D01"), url("D04")) {
			t.Error("different thumbnail")
		}
	}
	if !AllowFamilyImage("http://127.0.0.1:18322/demo-art/1.png", "") || !AllowFamilyImage("other.jpg", "thumb.jpg") {
		t.Error("unrelated pictures must still follow ordinary visibility rules")
	}
}

func TestSoloSetRejectsInvalidManifest(t *testing.T) {
	for _, bad := range []string{
		"broken",
		`{"template":"other","extra":{"id":"D01","cast":["K1"]}}`,
		`{"template":"portrait","extra":{"id":"D../","cast":["K1"]}}`,
		`{"template":"portrait","extra":{"id":"D13","cast":["K1","X"]}}`,
		`{"template":"portrait","scenes":[{"id":"D01","cast":["K1"]}],"extra":{"id":"D01","cast":["K2"]}}`,
	} {
		if soloSet([]byte(bad)) != nil {
			t.Error("invalid portrait catalog accepted")
		}
	}
}
