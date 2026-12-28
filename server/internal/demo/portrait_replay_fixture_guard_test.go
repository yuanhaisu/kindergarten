package demo

import (
	"os/exec"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

// No Docker process or network access, even when the exercise is opted out.
func TestPortraitReplayGuardOwnership(t *testing.T) {
	id := strings.Repeat("b", 64)
	c := replayContainer{name: "replay-test", owner: "sample-owner", id: id}
	good := id + "|/replay-test|sample-owner"
	got, err := c.ownedID(good)
	require.NoError(t, err)
	require.Equal(t, id, got)
	for _, row := range []string{
		id[:12] + "|/replay-test|sample-owner",
		strings.Repeat("f", 64) + "|/replay-test|sample-owner",
		strings.Repeat("x", 64) + "|/replay-test|sample-owner",
		id + "|/different|sample-owner",
		id + "|/replay-test|wrong",
		id + "|/replay-test|",
		good + "\n" + good,
	} {
		got, err = c.ownedID(row)
		require.ErrorIs(t, err, ErrGuard)
		require.Empty(t, got)
	}
}

func TestPortraitReplayGuardInterruptedCreate(t *testing.T) {
	// Docker created the container before either stdout or the CID file arrived.
	c := replayContainer{name: "replay-test", owner: "sample-owner"}
	id := strings.Repeat("c", 64)
	calls := 0
	c.cleanup(t, func(args ...string) (string, error) {
		calls++
		switch calls {
		case 1:
			require.Len(t, args, 5)
			require.Equal(t, []string{"container", "inspect", "--format"}, args[:3])
			require.Contains(t, args[3], replayOwnerLabel)
			require.NotContains(t, args[3], "Env")
			require.Equal(t, c.name, args[4])
			return id + "|/" + c.name + "|" + c.owner, nil
		case 2:
			require.Equal(t, []string{"rm", "--force", "--volumes", id}, args)
			return id, nil
		default:
			t.Fatal("unexpected docker call")
			return "", ErrGuard
		}
	})
	require.Equal(t, 2, calls)

	inspect := func(message string) error {
		_, err := c.lookup(func(...string) (string, error) {
			return "", &exec.ExitError{Stderr: []byte(message)}
		})
		return err
	}
	require.NoError(t, inspect("Error: No such container: "+c.name))
	require.NoError(t, inspect("Error: No such object: "+c.name))
	require.Error(t, inspect("Error: No such container: another"))
	require.Error(t, inspect("daemon offline"))
}

func TestPortraitReplayGuardPort(t *testing.T) {
	addr, ok := replayAddress("127.0.0.1:32789")
	require.True(t, ok)
	require.Equal(t, "127.0.0.1:32789", addr)
	for _, raw := range []string{
		"", "127.0.0.1", "127.0.0.1:0", "127.0.0.1:65536", "127.0.0.1:03306",
		"localhost:3306", "0.0.0.0:3306", "127.0.0.2:3306", "[::1]:3306",
		"127.0.0.1:3306\n0.0.0.0:3306", "127.0.0.1:3306/other",
	} {
		addr, ok = replayAddress(raw)
		require.False(t, ok)
		require.Empty(t, addr)
	}
}
