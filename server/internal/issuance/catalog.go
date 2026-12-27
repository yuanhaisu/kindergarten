// Package issuance verifies operator-controlled evidence, never platform request
// fields. The service mounts this directory read-only, separately from secrets.
package issuance

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

var (
	ErrEvidence   = errors.New("release evidence unavailable or incompatible")
	appPattern    = regexp.MustCompile("^wx[0-9a-f]{16}$")
	tokenPattern  = regexp.MustCompile("^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$")
	digestPattern = regexp.MustCompile("^[0-9a-f]{64}$")
	fieldPattern  = regexp.MustCompile("^[a-z][a-z0-9_]*$")
	invalidName   = regexp.MustCompile(`(?i)[^\p{L}\p{M}\p{N}\p{P}\p{S}\p{Z}]|[<>/\\\x{fffd}]|https?:|wx[0-9a-f]{16}|` +
		`(?:secret|token|password|session[_-]?key)[\s\p{Z}]*[:=]`)
)

// ValidName accepts only canonical, buildable public names. An allowlist of
// assigned categories also excludes unassigned Unicode code points (Cn).
func ValidName(name string) bool {
	return name != "" && utf8.ValidString(name) && strings.TrimSpace(name) == name &&
		utf8.RuneCountInString(name) <= 64 && !invalidName.MatchString(name)
}

func ValidVersion(s string) bool {
	return tokenPattern.MatchString(s) && !strings.HasSuffix(s, ".") && !strings.Contains(s, "..")
}

type Catalog struct {
	Directory   string
	Environment string
	Now         func() time.Time
}
type Target struct {
	KindergartenID uint64 `json:"kindergarten_id"`
	AppID          string `json:"app_id"`
	PeerID         string `json:"peer_app_id"`
	Role           string `json:"role"`
	Name           string `json:"name"`
}
type Receipt struct {
	Target
	Environment    string    `json:"environment"`
	ReleaseVersion string    `json:"release_version"`
	BrandVersion   string    `json:"brand_version"`
	BrandSHA256    string    `json:"brand_sha256"`
	BuildSHA256    string    `json:"build_sha256"`
	ReviewRef      string    `json:"review_ref"`
	PublishedAt    time.Time `json:"published_at"`
}
type Brand struct {
	KindergartenID uint64 `json:"kindergarten_id"`
	Environment    string `json:"environment"`
	BrandVersion   string `json:"brand_version"`
	BrandSHA256    string `json:"brand_sha256"`
	Teacher        string `json:"teacher_app_id"`
	Parent         string `json:"parent_app_id"`
}
type Compatibility struct {
	TeacherBuild   string    `json:"teacher_build_sha256"`
	ParentBuild    string    `json:"parent_build_sha256"`
	KindergartenID uint64    `json:"kindergarten_id"`
	Environment    string    `json:"environment"`
	CheckedAt      time.Time `json:"checked_at"`
	EvidenceRef    string    `json:"evidence_ref"`
	Compatible     bool      `json:"compatible"`
}

func (r Receipt) Digest() string {
	return digestRecord(r)
}

func digestRecord(record any) string {
	raw, err := json.Marshal(record)
	if err != nil {
		return ""
	}
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:])
}

func (c Catalog) validTime(t time.Time) bool {
	now := time.Now
	if c.Now != nil {
		now = c.Now
	}
	return !t.IsZero() && !t.After(now())
}

func (t Target) valid() bool {
	return t.KindergartenID > 0 && appPattern.MatchString(t.AppID) && appPattern.MatchString(t.PeerID) && t.AppID != t.PeerID &&
		(t.Role == "teacher" || t.Role == "parent") && ValidName(t.Name)
}

func (c Catalog) Resolve(t Target, version string) (Receipt, error) {
	var r Receipt
	if !t.valid() || !ValidVersion(version) ||
		!c.read(t.AppID+"."+version+".json", &r) || r.Target != t || r.Environment != c.Environment ||
		r.ReleaseVersion != version || !ValidVersion(r.BrandVersion) || !ValidVersion(r.ReviewRef) ||
		!digestPattern.MatchString(r.BuildSHA256) || !digestPattern.MatchString(r.BrandSHA256) || !c.validTime(r.PublishedAt) {
		return Receipt{}, ErrEvidence
	}
	var brand Brand
	teacher, parent := t.AppID, t.PeerID
	if t.Role == "parent" {
		teacher, parent = parent, teacher
	}
	if !c.read("brand-"+strconv.FormatUint(t.KindergartenID, 10)+"-"+r.BrandVersion+".json", &brand) ||
		brand.KindergartenID != t.KindergartenID || brand.Environment != c.Environment || brand.BrandVersion != r.BrandVersion ||
		brand.BrandSHA256 != r.BrandSHA256 || brand.Teacher != teacher || brand.Parent != parent {
		return Receipt{}, ErrEvidence
	}
	return r, nil
}

// CheckMatrix checks measured pairings of already validated current and
// candidate receipts. An absent or negative observation is never approval.
func (c Catalog) CheckMatrix(teachers, parents []Receipt) error {
	if len(teachers) < 1 || len(teachers) > 2 || len(parents) < 1 || len(parents) > 2 {
		return ErrEvidence
	}
	for _, t := range teachers {
		for _, p := range parents {
			if t.Role != "teacher" || p.Role != "parent" || t.KindergartenID == 0 || t.KindergartenID != p.KindergartenID ||
				t.AppID != p.PeerID || p.AppID != t.PeerID || t.Environment != c.Environment || p.Environment != c.Environment ||
				!digestPattern.MatchString(t.BuildSHA256) || !digestPattern.MatchString(p.BuildSHA256) || t.BuildSHA256 == p.BuildSHA256 {
				return ErrEvidence
			}
			var row Compatibility
			if !c.read("compat-"+t.BuildSHA256+"-"+p.BuildSHA256+".json", &row) ||
				!row.Compatible || row.TeacherBuild != t.BuildSHA256 || row.ParentBuild != p.BuildSHA256 ||
				row.KindergartenID != t.KindergartenID || row.Environment != c.Environment || !c.validTime(row.CheckedAt) || !ValidVersion(row.EvidenceRef) {
				return ErrEvidence
			}
		}
	}
	return nil
}

const maxRecord = 8192

func (c Catalog) read(filename string, dst any) bool {
	if (c.Environment != "staging" && c.Environment != "production") || !filepath.IsAbs(c.Directory) || filepath.Base(filename) != filename {
		return false
	}
	directory, err := os.Lstat(c.Directory)
	if err != nil || !directory.IsDir() {
		return false
	}
	root, err := os.OpenRoot(c.Directory)
	if err != nil {
		return false
	}
	defer func() { _ = root.Close() }()
	current, err := root.Stat(".")
	if err != nil || !os.SameFile(directory, current) {
		return false
	}
	info, err := root.Lstat(filename)
	if err != nil || !info.Mode().IsRegular() || info.Size() < 1 || info.Size() > maxRecord {
		return false
	}
	f, err := root.Open(filename)
	if err != nil {
		return false
	}
	defer func() { _ = f.Close() }()
	opened, err := f.Stat()
	if err != nil || !os.SameFile(info, opened) {
		return false
	}
	raw, err := io.ReadAll(io.LimitReader(f, maxRecord+1))
	if err != nil || len(raw) > maxRecord || int64(len(raw)) != opened.Size() || !utf8.Valid(raw) {
		return false
	}
	// This format deliberately uses only flat records with exact field names.
	tokens := json.NewDecoder(bytes.NewReader(raw))
	if tok, err := tokens.Token(); err != nil || tok != json.Delim('{') {
		return false
	}
	seen := map[string]bool{}
	for tokens.More() {
		tok, err := tokens.Token()
		k, ok := tok.(string)
		if err != nil || !ok || !fieldPattern.MatchString(k) || seen[k] {
			return false
		}
		seen[k] = true
		value, err := tokens.Token()
		if _, nested := value.(json.Delim); err != nil || nested || value == nil {
			return false
		}
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	return dec.Decode(dst) == nil && dec.Decode(new(any)) == io.EOF
}
