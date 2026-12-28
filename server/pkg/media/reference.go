// Package media describes server-produced response fields, never client claims.
package media

// Reference preserves the immediate business object and its owner across
// nested DTOs. An identifier is a lookup constraint, not proof of permission.
type Reference struct {
	Field, Value, Source            string
	ID, ParentID, FileID, CheckinID uint64
	// A morning check may not exist yet. Its ID never identifies the child.
	StudentID, ClassID, PickupRecordID uint64
}
