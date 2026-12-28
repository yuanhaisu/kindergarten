package demo

import (
	"bytes"
	"encoding/base64"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"testing/iotest"

	"github.com/stretchr/testify/require"
)

func TestPortraitReplayExport(t *testing.T) {
	example := func() PortraitBook {
		return PortraitBook{
			Version: "other-metadata",
			Mark:    []byte("mark"),
			Photos:  map[string][]byte{"D04": {4}, "T1": {1}, "K2": {2}, "P2": {3}, "D02": []byte("excluded-group")},
			Scenes: []BookScene{
				{Key: "D02", Body: "excluded-caption"},
				{Key: "D04", Space: "S3", Author: "T2", Cast: []string{"P2", "K2"}, Body: "</script><script>synthetic</script>"},
			},
		}
	}
	phases := [3][3]int64{{0, 0, 0}, {1, 0, 1}, {1, 1, 0}}
	output, err := renderReplay(example(), phases)
	require.NoError(t, err)
	for _, needle := range []string{"other-metadata", "excluded-caption", "</script><script>synthetic", "/*REPLAY_KIT*/", base64.StdEncoding.EncodeToString([]byte("excluded-group"))} {
		require.False(t, bytes.Contains(output, []byte(needle)))
	}
	for _, needle := range []string{openingReply, experimentReply, followUp(1).submission, "default-src 'none'", "img-src data:", "微信真机待验", "仅供内部试讲"} {
		require.True(t, bytes.Contains(output, []byte(needle)))
	}
	for _, change := range []func(*PortraitBook){
		func(b *PortraitBook) { b.Mark = nil },
		func(b *PortraitBook) { delete(b.Photos, "D04") },
		func(b *PortraitBook) { delete(b.Photos, "P2") },
		func(b *PortraitBook) { delete(b.Photos, "K2") },
		func(b *PortraitBook) { delete(b.Photos, "T1") },
		func(b *PortraitBook) { b.Scenes = b.Scenes[:1] },
		func(b *PortraitBook) { b.Scenes = append(b.Scenes, b.Scenes[1]) },
		func(b *PortraitBook) { b.Scenes[1].Space = "S1" },
		func(b *PortraitBook) { b.Scenes[1].Author = "T1" },
		func(b *PortraitBook) { b.Scenes[1].Cast = []string{"P1", "K2"} },
	} {
		book := example()
		change(&book)
		output, err = renderReplay(book, phases)
		require.ErrorIs(t, err, ErrGuard)
		require.Nil(t, output)
	}
	phases[2][2] = 1
	output, err = renderReplay(example(), phases)
	require.ErrorIs(t, err, ErrGuard)
	require.Nil(t, output)
}

func TestPortraitReplayPublication(t *testing.T) {
	root := t.TempDir()
	first, err := publishReplay(root, strings.NewReader("edition-1"))
	require.NoError(t, err)
	second, err := publishReplay(root, strings.NewReader("edition-2"))
	require.NoError(t, err)
	require.NotEqual(t, first, second)
	failure := errors.New("test interruption")
	_, err = publishReplay(root, io.MultiReader(strings.NewReader("partial"), iotest.ErrReader(failure)))
	require.ErrorIs(t, err, failure)
	_, err = publishReplay(root, strings.NewReader(""))
	require.ErrorIs(t, err, ErrGuard)
	parent := filepath.Join(root, "_verify")
	entries, err := os.ReadDir(parent)
	require.NoError(t, err)
	require.Len(t, entries, 2)
	for folder, want := range map[string]string{first: "edition-1", second: "edition-2"} {
		data, err := os.ReadFile(filepath.Join(parent, folder, "小满的纸筒实验.html"))
		require.NoError(t, err)
		require.Equal(t, want, string(data))
	}
}

func TestPortraitReplayRejectLinkedDirectory(t *testing.T) {
	root, other := t.TempDir(), t.TempDir()
	link := filepath.Join(root, "_verify")
	if runtime.GOOS == "windows" {
		// A junction needs no special symlink privilege on the rehearsal laptop.
		cmd := exec.Command("powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
			"$ErrorActionPreference='Stop'; New-Item -ItemType Junction -Path $env:TEST_REPLAY_LINK -Target $env:TEST_REPLAY_DEST | Out-Null")
		cmd.Env = append(replayEnvironment(), "TEST_REPLAY_LINK="+link, "TEST_REPLAY_DEST="+other)
		require.NoError(t, cmd.Run())
	} else {
		require.NoError(t, os.Symlink(other, link))
	}
	_, err := publishReplay(root, strings.NewReader("blocked"))
	require.ErrorIs(t, err, ErrGuard)
	entries, err := os.ReadDir(other)
	require.NoError(t, err)
	require.Empty(t, entries)
}
