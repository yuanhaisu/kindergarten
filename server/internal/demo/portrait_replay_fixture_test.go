package demo

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/netip"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"time"

	driver "github.com/go-sql-driver/mysql"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// This exercise commits service transactions. Never accept a DSN, an existing
// container, a remote Docker context or an installed instance from the caller.
func replayDocker(args ...string) (string, error) {
	return replayDockerWithPassword("", args...)
}

func replayDockerWithPassword(password string, args ...string) (string, error) {
	host := "unix:///var/run/docker.sock"
	if runtime.GOOS == "windows" {
		host = "npipe:////./pipe/docker_engine"
	}
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "docker", append([]string{"--host", host}, args...)...)
	cmd.Env = replayEnvironment()
	if password != "" && len(args) > 0 && args[0] == "create" {
		cmd.Env = append(cmd.Env, "MYSQL_PASSWORD="+password)
	}
	out, err := cmd.Output()
	return strings.TrimSpace(string(out)), err
}

func replayEnvironment() []string {
	var env []string
	for _, key := range []string{"PATH", "SystemRoot", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "HOME", "TEMP", "TMP", "TMPDIR", "GOPATH", "GOCACHE", "GOTMPDIR", "GOROOT"} {
		if value := os.Getenv(key); value != "" {
			env = append(env, key+"="+value)
		}
	}
	return env
}

func replayAddress(value string) (string, bool) {
	addr, err := netip.ParseAddrPort(value)
	if err != nil || addr.Addr().String() != "127.0.0.1" || addr.Port() == 0 || addr.String() != value {
		return "", false
	}
	return addr.String(), true
}

func replayKey() string {
	var b [20]byte
	rand.Read(b[:])
	return hex.EncodeToString(b[:]) + "Az8"
}

const replayOwnerLabel = "io.taoyuan.replay.owner"

var replayFullID = regexp.MustCompile("^[a-f0-9]{64}$")

type replayContainer struct {
	name, owner, id string
}

func (c replayContainer) ownedID(row string) (string, error) {
	fields := strings.Split(row, "|")
	if len(fields) != 3 || !replayFullID.MatchString(fields[0]) || (c.id != "" && c.id != fields[0]) ||
		c.name == "" || fields[1] != "/"+c.name || c.owner == "" || fields[2] != c.owner {
		return "", ErrGuard
	}
	return fields[0], nil
}

// Inspect this exact random name only. Never dump Config.Env or treat a daemon
// failure as evidence of removal. Docker may not have returned a CID yet.
func (c replayContainer) lookup(run func(...string) (string, error)) (string, error) {
	const format = "{{.Id}}|{{.Name}}|{{index .Config.Labels \"" + replayOwnerLabel + "\"}}"
	row, err := run("container", "inspect", "--format", format, c.name)
	if err != nil {
		var exit *exec.ExitError
		if errors.As(err, &exit) {
			msg := strings.TrimSpace(string(exit.Stderr))
			if strings.HasSuffix(msg, "No such container: "+c.name) || strings.HasSuffix(msg, "No such object: "+c.name) {
				return "", nil
			}
		}
		return "", err
	}
	return c.ownedID(row)
}

func (c replayContainer) cleanup(t *testing.T, run func(...string) (string, error)) {
	t.Helper()
	// An interrupted create may still be completing inside the local daemon.
	for attempt := 0; attempt < 6; attempt++ {
		id, err := c.lookup(run)
		require.True(t, err == nil, "could not verify disposable database ownership")
		if id == "" {
			if c.id != "" || attempt == 5 {
				t.Log("disposable database absent")
				return
			}
		} else {
			// This also removes a never-started container after a failed start.
			c.id = id
			removed, err := run("rm", "--force", "--volumes", id)
			if err == nil && removed == id {
				t.Log("disposable database removed")
				return
			}
		}
		time.Sleep(400 * time.Millisecond)
	}
	t.Fatal("disposable database cleanup failed")
}

// Use a per-connector logger. The Docker port can accept a socket before MySQL
// is serving packets. Keep retries synchronous so none can outlive cleanup.
func openReplayDatabase(t *testing.T, dsn string) *gorm.DB {
	t.Helper()
	cfg, err := driver.ParseDSN(dsn)
	require.True(t, err == nil, "disposable connection settings")
	cfg.Logger = log.New(io.Discard, "", 0)
	cfg.ReadTimeout = 5 * time.Second
	connector, err := driver.NewConnector(cfg)
	require.True(t, err == nil, "disposable connector")
	pool := sql.OpenDB(connector)
	t.Cleanup(func() { require.True(t, pool.Close() == nil, "close disposable pool") })
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	for pool.PingContext(ctx) != nil {
		select {
		case <-ctx.Done():
			t.Fatal("local database readiness")
		case <-time.After(time.Second):
		}
	}
	db, err := gorm.Open(mysql.New(mysql.Config{Conn: pool, DSN: dsn, SkipInitializeWithVersion: true}), &gorm.Config{DisableAutomaticPing: true, Logger: logger.Default.LogMode(logger.Silent)})
	require.True(t, err == nil, "open disposable database")
	return db
}

func openReplayFixture(t *testing.T) (*gorm.DB, Roster, uint64) {
	t.Helper()
	script, err := filepath.Abs("../../../deploy/demo/init.sql")
	require.NoError(t, err)
	password := replayKey()
	cidfile := filepath.Join(t.TempDir(), "container.id")
	container := replayContainer{name: "taoyuan-replay-" + strings.ToLower(rand.Text()), owner: rand.Text()}
	t.Cleanup(func() { container.cleanup(t, replayDocker) })
	id, err := replayDockerWithPassword(password, "create", "--name", container.name,
		"--label", replayOwnerLabel+"="+container.owner, "--cidfile", cidfile,
		"--rm", "--pull=never", "--log-driver=none",
		"--tmpfs", "/var/lib/mysql", "-p", "127.0.0.1::3306",
		"--mount", "type=bind,source="+script+",target=/docker-entrypoint-initdb.d/01-demo.sql,readonly",
		"-e", "TZ=Asia/Shanghai", "-e", "MYSQL_RANDOM_ROOT_PASSWORD=yes", "-e", "MYSQL_DATABASE=kindergarten_demo",
		"-e", "MYSQL_USER=demo_runner", "-e", "MYSQL_PASSWORD", "mysql:8.0", "--skip-log-bin")
	fileID, readErr := os.ReadFile(cidfile)
	if readErr == nil && replayFullID.MatchString(strings.TrimSpace(string(fileID))) {
		container.id = strings.TrimSpace(string(fileID))
	}
	require.True(t, err == nil && container.id != "" && id == container.id, "local Docker and cached mysql:8.0 required")
	verified, err := container.lookup(replayDocker)
	require.True(t, err == nil && verified == id, "verify disposable database before start")
	started, err := replayDocker("start", id)
	require.True(t, err == nil && started == id, "start disposable database")
	port, err := replayDocker("port", id, "3306/tcp")
	address, ok := replayAddress(port)
	require.True(t, err == nil && ok, "disposable loopback port")
	dsn := "demo_runner:" + password + "@tcp(" + address + ")/kindergarten_demo?charset=utf8mb4&parseTime=True&loc=Asia%2FShanghai&timeout=2s"
	db := openReplayDatabase(t, dsn)
	enrolled, err := InstallState(db, portraitOrigin, "portrait")
	require.True(t, err == nil && !enrolled, "empty demo marker")

	// Only the new database and isolated launch settings reach the standard
	// migration and seed commands. No user configuration file is loaded.
	ini := filepath.Join(t.TempDir(), "replay.ini")
	require.NoError(t, os.WriteFile(ini, []byte("[app]\ngin_mode=debug\n"), 0600))
	run := func(command string, args ...string) {
		t.Helper()
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
		defer cancel()
		cmd := exec.CommandContext(ctx, "go", append([]string{"run", "-p", "1", "./cmd/" + command}, args...)...)
		cmd.Dir = "../.."
		cmd.Env = append(replayEnvironment(), "CONFIG_PATH="+ini, "MYSQL_DSN="+dsn,
			"GOPROXY=off", "GOTOOLCHAIN=local", "GOENV=off", "GOMAXPROCS=2",
			"WECHAT_TEACHER_APP_ID=demo_teacher_portrait", "WECHAT_PARENT_APP_ID=demo_parent_portrait")
		for _, key := range []string{"JWT_SECRET", "JWT_PLATFORM_SECRET"} {
			cmd.Env = append(cmd.Env, key+"="+replayKey())
		}
		require.True(t, cmd.Run() == nil, "isolated "+command)
	}
	run("migrate", "up")
	require.True(t, Initialize(db, "portrait", portraitOrigin, replayKey(), replayKey()) == nil, "initialize disposable portrait")
	t.Setenv("DEMO_API_ORIGIN", portraitOrigin)
	require.True(t, InstallPortraitMark(db) == nil, "install portrait mark")
	run("seedbase")
	w, err := guard(db)
	require.True(t, err == nil, "portrait guard")
	var r Roster
	require.NoError(t, json.Unmarshal([]byte(w.Roster), &r))
	require.True(t, w.Template == "portrait" && w.School > 0 && r.PortraitMembers != nil && r.Operator > 0, "dedicated sample")
	report, err := Run(db, "prepare", strconv.FormatUint(r.Operator, 10), w.Revision)
	require.True(t, err == nil, "prepare portrait")
	require.True(t, len(report.Checks) == 0, "sample readiness")
	return db, r, w.School
}
