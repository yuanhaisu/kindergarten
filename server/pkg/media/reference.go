// Package media describes server-produced response fields, never client claims.
package media

// Reference preserves the immediate business object and its owner across
// nested DTOs. An identifier is a lookup constraint, not proof of permission.
type Reference struct {
	// A member and a student can share a numeric ID and the same image.
	// Never reuse a student authorization to sign the member's profile.
	MemberAvatar                    bool
	Field, Value, Source            string
	ID, ParentID, FileID, CheckinID uint64
	// A morning check may not exist yet. Its ID never identifies the child.
	StudentID, ClassID, PickupRecordID uint64
}
