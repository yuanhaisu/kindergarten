package main

import (
	"context"
	"errors"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	mysqldrv "github.com/go-sql-driver/mysql"
	"github.com/stretchr/testify/require"
)

const targetDialMarker = "synthetic MySQL dial"

const (
	// Keep the redaction assertions tied to the exact markers in the CLI inputs.
	targetAPICanary = "synthetic-config-secret"
	targetEnvCanary = "synthetic-env-secret"

	apiTargetDSN       = "example_api:" + targetAPICanary + "@tcp(mysql.invalid:3306)/example_db?parseTime=true"
	migrationTargetDSN = "example_migrator:" + targetEnvCanary + "/with@syntax@tcp(mysql.invalid:3306)/example%5Fdb?timeout=2s"
)

func TestMigrationTargetRejectsMismatchBeforeDial(t *testing.T) {
	const migrationDSN = "example_migrator:" + targetEnvCanary + "@tcp(mysql.invalid:3306)/other_db?timeout=2s"

	output := runTargetCLI(t, "[mysql]\ndsn = "+apiTargetDSN+"\n", migrationDSN, "deploy-up")
	require.Contains(t, output, "migration target does not match the API database target")
	require.NotContains(t, output, targetDialMarker)
}

func TestMigrationTargetRejectsUnverifiedConnections(t *testing.T) {
	const apiINI = "[mysql]\ndsn = " + apiTargetDSN + "\n"
	for _, tc := range []struct {
		name string
		ini  string
		dsn  string
		args []string
		want string
	}{
		{"status different endpoint", apiINI, "u:p@tcp(other.invalid:3306)/example_db", []string{"-verify-target", "status"}, "does not match"},
		{"up-to different port", apiINI, "u:p@tcp(mysql.invalid:3307)/example_db", []string{"-verify-target", "up-to", "26"}, "does not match"},
		{"different network", apiINI, "u:p@tcp4(mysql.invalid:3306)/example_db", []string{"deploy-up"}, "does not match"},
		{"case-sensitive database", apiINI, "u:p@tcp(mysql.invalid:3306)/Example_db", []string{"deploy-up"}, "does not match"},
		{"missing migration DSN", apiINI, "", []string{"deploy-up"}, "MYSQL_DSN is required"},
		{"missing API DSN", "[redis]\ndb=0\n", migrationTargetDSN, []string{"deploy-up"}, "API [mysql] dsn: an explicit"},
		{"default network and address", apiINI, "u:p@/example_db", []string{"deploy-up"}, "migration MYSQL_DSN: an explicit"},
		{"default TCP port", apiINI, "u:p@tcp(mysql.invalid)/example_db", []string{"deploy-up"}, "migration MYSQL_DSN: an explicit"},
		{"missing database", apiINI, "u:p@tcp(mysql.invalid:3306)/", []string{"deploy-up"}, "migration MYSQL_DSN: an explicit"},
		{"malformed INI", targetAPICanary + "\n", migrationTargetDSN, []string{"deploy-up"}, "cannot read the API configuration"},
		{"malformed migration DSN", apiINI, "u:p@tcp(mysql.invalid:3306)/example_db?tls=" + targetEnvCanary, []string{"deploy-up"}, "migration MYSQL_DSN: invalid MySQL DSN"},
		{"database override", apiINI, migrationTargetDSN, []string{"-database", "other_db", "deploy-up"}, "-database is not allowed"},
		{"empty database override", apiINI, migrationTargetDSN, []string{"-verify-target", "-database=", "status"}, "-database is not allowed"},
		{"deploy-up arguments", apiINI, "", []string{"deploy-up", "26"}, "deploy-up does not accept arguments"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			output := runTargetCLI(t, tc.ini, tc.dsn, tc.args...)
			require.Contains(t, output, tc.want)
			require.NotContains(t, output, targetDialMarker)
		})
	}
}

func TestVerifiedTargetOnlyAcceptsDocumentedCommands(t *testing.T) {
	for _, args := range [][]string{
		{}, {"up"}, {"down"}, {"status", "25"}, {"up-to"}, {"up-to", "23"},
		{"up-to", "33"}, {"up-to", "024"}, {"up-to", "25", "32"},
	} {
		t.Run(fmt.Sprint(args), func(t *testing.T) {
			output := runTargetCLI(t, "[mysql]\ndsn = "+apiTargetDSN+"\n", migrationTargetDSN, append([]string{"-verify-target"}, args...)...)
			require.Contains(t, output, "invalid verified migration command")
			require.NotContains(t, output, targetDialMarker)
		})
	}
}

func TestMigrationTargetAllowsSeparateAccountsAndParameters(t *testing.T) {
	for _, args := range [][]string{
		{"deploy-up"},
		{"-verify-target", "status"},
		{"-verify-target", "up-to", "26"},
	} {
		output := runTargetCLI(t, "[mysql]\ndsn = "+apiTargetDSN+"\n", migrationTargetDSN, args...)
		require.Contains(t, output, targetDialMarker)
	}
}

func TestMigrationTargetAllowsCaseDistinctAccounts(t *testing.T) {
	const migrationDSN = "Example_api:" + targetEnvCanary + "@tcp(mysql.invalid:3306)/example_db"
	output := runTargetCLI(t, "[mysql]\ndsn = "+apiTargetDSN+"\n", migrationDSN, "deploy-up")
	require.Contains(t, output, targetDialMarker)
}

func TestMigrationTargetRejectsSharedAccountBeforeDial(t *testing.T) {
	const migrationDSN = "example_api:" + targetEnvCanary + "/with@syntax@tcp(mysql.invalid:3306)/example_db"
	for _, tc := range []struct {
		name string
		args []string
	}{
		{"deploy-up", []string{"deploy-up"}},
		{"status", []string{"-verify-target", "status"}},
		{"up-to", []string{"-verify-target", "up-to", "26"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			output := runTargetCLI(t, "[mysql]\ndsn = "+apiTargetDSN+"\n", migrationDSN, tc.args...)
			require.NotContains(t, output, targetDialMarker)
			require.Contains(t, output, "migration and API MySQL usernames must differ")
			require.NotContains(t, output, "example_api")
		})
	}
}

func TestMigrationTargetRejectsUnspecifiedAccountBeforeDial(t *testing.T) {
	const endpoint = "tcp(mysql.invalid:3306)/example_db"
	for _, tc := range []struct {
		name   string
		apiDSN string
		dsn    string
		args   []string
		want   string
	}{
		{"API omitted username", endpoint, migrationTargetDSN, []string{"deploy-up"}, "API [mysql] dsn"},
		{"migration omitted username", apiTargetDSN, endpoint, []string{"-verify-target", "status"}, "migration MYSQL_DSN"},
		{"migration empty username", apiTargetDSN, ":" + targetEnvCanary + "@" + endpoint, []string{"-verify-target", "up-to", "26"}, "migration MYSQL_DSN"},
		{"migration blank username", apiTargetDSN, " \t:" + targetEnvCanary + "@" + endpoint, []string{"deploy-up"}, "migration MYSQL_DSN"},
		{"API NUL in username", "example_migrator\x00alias:" + targetAPICanary + "@" + endpoint, migrationTargetDSN, []string{"deploy-up"}, "API [mysql] dsn"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			output := runTargetCLI(t, "[mysql]\ndsn = "+tc.apiDSN+"\n", tc.dsn, tc.args...)
			require.NotContains(t, output, targetDialMarker)
			require.Contains(t, output, tc.want+": an explicit MySQL username is required")
			require.NotContains(t, output, "example_migrator")
		})
	}
}

func TestMigrationTargetPreservesRawDatabaseOverride(t *testing.T) {
	output := runTargetCLI(t, "[mysql]\ndsn = "+apiTargetDSN+"\n", "", "-database", "other_db", "status")
	require.Contains(t, output, targetDialMarker)
}

func runTargetCLI(t *testing.T, ini, migrationDSN string, args ...string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "app.ini")
	require.NoError(t, os.WriteFile(path, []byte(ini), 0600))
	t.Setenv("CONFIG_PATH", path)
	t.Setenv("MYSQL_DSN", migrationDSN)
	cmd := exec.Command(os.Args[0], append([]string{"-test.run=^TestMigrationTargetCLIHelper$", "--"}, args...)...)
	output, err := cmd.CombinedOutput()
	var failedCommand *exec.ExitError
	require.ErrorAs(t, err, &failedCommand, "%s", output)
	require.Equal(t, 1, failedCommand.ExitCode(), "%s", output)
	require.NotContains(t, string(output), targetAPICanary)
	require.NotContains(t, string(output), targetEnvCanary)
	return string(output)
}

func TestMigrationTargetCLIHelper(t *testing.T) {
	for i, arg := range os.Args {
		if arg == "--" {
			os.Args = append(os.Args[:1], os.Args[i+1:]...)
			mysqldrv.RegisterDialContext("tcp", func(context.Context, string) (net.Conn, error) {
				fmt.Fprintln(os.Stderr, targetDialMarker)
				return nil, errors.New(targetDialMarker)
			})
			main()
			t.Fatal("expected command to exit")
		}
	}
}
