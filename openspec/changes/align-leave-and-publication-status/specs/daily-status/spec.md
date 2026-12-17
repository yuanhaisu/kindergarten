## ADDED Requirements

### Requirement: Independent daily facts
Portals SHALL use effective attendance for the school day without replacing physical transfer state.

#### Scenario: Arrival during approved leave
- **WHEN** a teacher registers a drop-off during approved leave
- **THEN** pickup remains available and the drop-off creates neither a punch nor a review

#### Scenario: Separate punch
- **WHEN** an attendance punch overlaps approved leave
- **THEN** leave takes priority pending principal review and only the decision for that day changes the result

#### Scenario: Attendance query unavailable on the family homepage
- **WHEN** the attendance query fails for a bound child
- **THEN** the homepage remains available with attendance status `unknown`, a temporary unavailability label and no arrival time

### Requirement: Publication clock
Published notices SHALL use publication time for display and ordering, retaining creation time for audit.

#### Scenario: Delayed publication
- **WHEN** a notice is published after creation
- **THEN** the teacher feed uses publication time with creation time as a fallback
