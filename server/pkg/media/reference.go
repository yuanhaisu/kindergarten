// Package media describes server-produced response fields, never client claims.
package media

// Reference preserves the immediate business object and its owner across
// nested DTOs. An identifier is a lookup constraint, not proof of permission.
type Reference struct {
	Field, Value, Source            string
	ID, ParentID, FileID, CheckinID uint64
}
