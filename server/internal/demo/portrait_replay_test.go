package demo

import (
	"bytes"
	"crypto/rand"
	_ "embed"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/stretchr/testify/require"
)

//go:embed testdata/portrait_replay.html
var replayPage []byte

const (
	openingReply    = "明天一起试试毛巾和地垫。"
	experimentReply = "小满把毛巾对折，真的让纸筒停在了车站。明天我们把毛巾铺平，看看它还会停在哪里。"
)

// Never serialize a model, result map, roster, inventory or entire book. All
// narrative text comes from the fixed exercise. Only task counts come from reads.
func renderReplay(book PortraitBook, counts [3][3]int64) ([]byte, error) {
	placeholder := []byte("/*REPLAY_KIT*/")
	if counts != [3][3]int64{{0, 0, 0}, {1, 0, 1}, {1, 1, 0}} || len(book.Mark) == 0 || bytes.Count(replayPage, placeholder) != 1 {
		return nil, ErrGuard
	}
	start, next := rehearsalPrompts[0], followUp(1)
	kit := struct {
		Mark                                                                            []byte
		Photos                                                                          map[string][]byte
		Scene, Question, Observation, FirstReply, Title, Instruction, Submission, Reply string
		Counts                                                                          [3][3]int64
	}{
		Mark: book.Mark, Photos: map[string][]byte{}, Counts: counts,
		Question: start.title, Observation: start.submission, FirstReply: openingReply,
		Title: next.title, Instruction: next.description, Submission: next.submission, Reply: experimentReply,
	}
	for _, s := range book.Scenes {
		if s.Key != "D04" {
			continue
		}
		if kit.Scene != "" || s.Space != "S3" || s.Author != "T2" || !slices.Equal(s.Cast, []string{"P2", "K2"}) || s.Body == "" {
			return nil, ErrGuard
		}
		kit.Scene = s.Body
	}
	if kit.Scene == "" {
		return nil, ErrGuard
	}
	for _, id := range []string{"D04", "P2", "K2", "T1"} {
		if len(book.Photos[id]) == 0 {
			return nil, ErrGuard
		}
		kit.Photos[id] = book.Photos[id]
	}
	encoded, err := json.Marshal(kit)
	if err != nil {
		return nil, err
	}
	return bytes.Replace(replayPage, placeholder, encoded, 1), nil
}

func TestPortraitFamilyReplay(t *testing.T) {
	if os.Getenv("TAOYUAN_REPLAY") != "1" {
		t.Skip("opt in to disposable Docker rehearsal")
	}
	_, err := CheckPortraitAssets("portrait")
	require.NoError(t, err)
	mark, err := previewMark()
	require.True(t, err == nil && len(mark) > 0, "verified portrait logo required")
	var output []byte
	if !t.Run("fresh", func(t *testing.T) {
		db, r, school := openReplayFixture(t)
		book, err := ExportPortraitBook(db)
		require.NoError(t, err)
		counts := traceFamilyActivity(t, db, r, school)
		output, err = renderReplay(book, counts)
		require.NoError(t, err)
	}) {
		return
	}
	// The subtest has closed the pool and stopped its own container.
	if len(output) == 0 {
		t.Skip("fresh rehearsal was filtered out")
	}
	folder, err := publishReplay("../../..", bytes.NewReader(output))
	require.NoError(t, err)
	t.Log("offline replay", folder)
}

// Build a new edition under the repository's private output directory. Never
// publish an incomplete file or reuse the path of a previous successful run.
func publishReplay(repo string, content io.Reader) (string, error) {
	root, err := os.OpenRoot(repo)
	if err != nil {
		return "", err
	}
	defer func() { _ = root.Close() }()
	const base = "_verify"
	if err = root.Mkdir(base, 0700); err != nil && !errors.Is(err, os.ErrExist) {
		return "", err
	}
	info, err := root.Lstat(base)
	if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return "", ErrGuard
	}
	folder := filepath.Join(base, "portrait-replay-"+rand.Text())
	if err = root.Mkdir(folder, 0700); err != nil {
		return "", err
	}
	tmp := filepath.Join(folder, ".replay.tmp")
	exported := false
	defer func() {
		if !exported {
			_ = root.Remove(tmp)
			_ = root.Remove(folder)
		}
	}()
	file, err := root.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return "", err
	}
	n, writeErr := io.Copy(file, content)
	if err = errors.Join(writeErr, file.Close()); err != nil {
		return "", err
	}
	if n == 0 {
		return "", ErrGuard
	}
	if err = root.Rename(tmp, filepath.Join(folder, "小满的纸筒实验.html")); err != nil {
		return "", err
	}
	exported = true
	return filepath.Base(folder), nil
}
