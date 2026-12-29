package repository

import (
	"context"
	"regexp"
	"strings"

	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
)

// RosterDisplay is the garden's business record, never a member's miniapp
// profile. It is only a projection: callers still establish access and scope.
type RosterDisplay struct {
	Nickname     string
	Avatar       string
	Gender       int
	IDCardNumber string
}

var (
	rosterAlias  = regexp.MustCompile("^[a-zA-Z_][a-zA-Z0-9_]*$")
	rosterGarden = regexp.MustCompile("^[a-zA-Z_][a-zA-Z0-9_]*[.][a-zA-Z_][a-zA-Z0-9_]*$")
)

// A role supplied by the business record limits which local archive may
// contribute a name. For unattributed actions require an unambiguous role.
func rosterDisplayJoins(user, role string) string {
	roleFilter := ""
	switch role {
	case "":
		// Ambiguous attribution is rejected by the caller's cardinality check.
	case domain.ClientRoleTeacher, domain.ClientRoleParent, "admin":
		roleFilter = " AND BINARY rd_r.role='" + role + "'"
	default:
		roleFilter = " AND 1=0"
	}
	return ` LEFT JOIN user_roles rd_r ON rd_r.user_id=` + user + `.id AND rd_r.kindergarten_id=rd_k.id
   AND rd_r.deleted_at IS NULL AND BINARY rd_k.app_channel='dedicated'` + roleFilter + `
 LEFT JOIN teacher_profiles rd_t ON BINARY rd_r.role='teacher' AND rd_t.user_id=rd_r.user_id
   AND rd_t.kindergarten_id=rd_k.id AND rd_t.deleted_at IS NULL
 LEFT JOIN parent_profiles rd_p ON BINARY rd_r.role='parent' AND rd_p.user_id=rd_r.user_id
   AND rd_p.kindergarten_id=rd_k.id AND rd_p.deleted_at IS NULL
 LEFT JOIN dedicated_contacts rd_c ON rd_c.user_id=rd_r.user_id AND rd_c.kindergarten_id=rd_k.id AND rd_c.role=BINARY rd_r.role`
}

// Dedicated enrollment creates a new account with neither a shared login
// nor an avatar. Its contact can still be unconfirmed or inactive. A local
// admin has a password login instead. Keep evidence of other roles, even
// soft-deleted ones; loss of a role must not make an old account look new.
// Reads and edits share the same ownership criteria.
func rosterRecordedHere(user string) string {
	return rosterOwnership(user, false)
}

func rosterOwnership(user string, locked bool) string {
	lock := ""
	if locked {
		lock = " FOR SHARE"
	}
	return strings.NewReplacer("@u", user, "@lock", lock).Replace(`rd_r.id IS NOT NULL AND COALESCE(@u.avatar,'')=''
 AND (BINARY rd_r.role='admin' OR (rd_c.id IS NOT NULL AND (rd_t.id IS NOT NULL OR rd_p.id IS NOT NULL)
  AND COALESCE(@u.phone,'')='' AND COALESCE(@u.password_hash,'')=''))
 AND NOT EXISTS (SELECT 1 FROM user_roles rh WHERE rh.user_id=rd_r.user_id AND rh.id<>rd_r.id@lock)
 AND NOT EXISTS (SELECT 1 FROM user_identities ri LEFT JOIN clients rc
  ON rc.app_id=ri.app_id AND BINARY rc.app_id=BINARY ri.app_id AND rc.deleted_at IS NULL
  AND BINARY rc.scope_kind='kindergarten' AND rc.scope_id=rd_k.id AND BINARY rc.role=BINARY rd_r.role
  WHERE ri.user_id=rd_r.user_id AND rc.id IS NULL@lock)
 AND NOT EXISTS (SELECT 1 FROM dedicated_contacts rh WHERE rh.user_id=rd_r.user_id
  AND (rh.kindergarten_id<>rd_k.id OR rh.role<>BINARY rd_r.role)@lock)
 AND NOT EXISTS (SELECT 1 FROM dedicated_member_revisions rh WHERE rh.user_id=rd_r.user_id
  AND (rh.kindergarten_id<>rd_k.id OR rh.role<>BINARY rd_r.role)@lock)
 AND NOT EXISTS (SELECT 1 FROM teacher_profiles rh WHERE rh.user_id=rd_r.user_id
  AND (rh.kindergarten_id<>rd_k.id OR BINARY rd_r.role<>'teacher')@lock)
 AND NOT EXISTS (SELECT 1 FROM parent_profiles rh WHERE rh.user_id=rd_r.user_id
  AND (rh.kindergarten_id<>rd_k.id OR BINARY rd_r.role<>'parent')@lock)`)
}

// LockRosterEdit resolves the visible business label and the permission to
// change account fields from the same current record. Locking the outer row
// alone would leave the ownership subqueries on a prior repeatable-read view.
func LockRosterEdit(ctx context.Context, tx *gorm.DB, kg, uid uint64, role string) (RosterDisplay, bool, error) {
	var rows []struct {
		RecordedHere       bool
		Nickname, RealName string
		Gender             int
	}
	err := tx.WithContext(ctx).Raw(`SELECT (`+rosterOwnership("u", true)+`) AS recorded_here,
 u.nickname, u.gender, COALESCE(rd_t.real_name,rd_p.real_name,'') AS real_name
 FROM users u
 JOIN kindergartens rd_k ON rd_k.id=? AND rd_k.deleted_at IS NULL AND BINARY rd_k.app_channel='dedicated'`+
		rosterDisplayJoins("u", role)+`
 WHERE u.id=? AND u.deleted_at IS NULL AND rd_r.id IS NOT NULL FOR UPDATE`, kg, uid).Scan(&rows).Error
	if err != nil {
		return RosterDisplay{}, false, err
	}
	if len(rows) != 1 {
		return RosterDisplay{}, false, gorm.ErrRecordNotFound
	}
	r := rows[0]
	if !r.RecordedHere {
		return RosterDisplay{Nickname: r.RealName}, false, nil
	}
	return RosterDisplay{Nickname: r.Nickname, Gender: r.Gender}, true, nil
}

// RosterNicknameSQL accepts only a static users alias and a qualified
// kindergarten column (or one bound "?"). Use the same expression in SELECT
// and WHERE, before counting and paging. Missing scope yields a neutral name.
func RosterNicknameSQL(userAlias, kindergartenExpr, role string) string {
	if !rosterAlias.MatchString(userAlias) || (kindergartenExpr != "?" && !rosterGarden.MatchString(kindergartenExpr)) {
		return "''"
	}
	return `COALESCE((SELECT CASE WHEN COUNT(*)=1 THEN MAX(CASE WHEN BINARY rd_k.app_channel='shared' OR (` + rosterRecordedHere(userAlias) + `)
  THEN ` + userAlias + `.nickname ELSE COALESCE(rd_t.real_name,rd_p.real_name) END) END
  FROM kindergartens rd_k` + rosterDisplayJoins(userAlias, role) + `
  WHERE rd_k.id=` + kindergartenExpr + ` AND rd_k.deleted_at IS NULL),'')`
}

// LoadRosterDisplays resolves a batch in one snapshot. A missing account or
// garden must never trigger a caller-side fallback to the global profile.
func LoadRosterDisplays(ctx context.Context, db *gorm.DB, kg uint64, role string, ids []uint64) (map[uint64]RosterDisplay, error) {
	out := make(map[uint64]RosterDisplay, len(ids))
	if kg == 0 || len(ids) == 0 {
		return out, nil
	}
	var rows []struct {
		ID            uint64
		Shared        bool
		RecordedHere  bool
		RealName      string
		RosterDisplay `gorm:"embedded"`
	}
	err := db.WithContext(ctx).Table("users rd_u").
		Select(`rd_u.id, BINARY rd_k.app_channel='shared' AS shared, (`+rosterRecordedHere("rd_u")+`) AS recorded_here,
   COALESCE(rd_t.real_name,rd_p.real_name,'') AS real_name,
   rd_u.nickname,rd_u.avatar,rd_u.gender,rd_u.id_card_number`).
		Joins("JOIN kindergartens rd_k ON rd_k.id=? AND rd_k.deleted_at IS NULL", kg).
		Joins(rosterDisplayJoins("rd_u", role)).
		Where("rd_u.id IN ? AND rd_u.deleted_at IS NULL", ids).Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		if _, duplicate := out[row.ID]; duplicate {
			out[row.ID] = RosterDisplay{}
			continue
		}
		switch {
		case row.Shared:
			out[row.ID] = row.RosterDisplay
		case row.RecordedHere:
			out[row.ID] = RosterDisplay{Nickname: row.Nickname, Gender: row.Gender, IDCardNumber: row.IDCardNumber}
		default:
			out[row.ID] = RosterDisplay{Nickname: row.RealName}
		}
	}
	return out, nil
}
