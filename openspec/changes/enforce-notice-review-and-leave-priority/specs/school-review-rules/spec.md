## ADDED Requirements
### Requirement: Approved leave takes precedence
The system SHALL count approved leave once per student per covered day, retaining check-ins for principal review.

#### Scenario: Conflicting attendance
- **WHEN** an approved leave overlaps a check-in
- **THEN** the daily count includes only leave and the principal sees the conflict and original check-in

### Requirement: Review before delivery
The system SHALL gate new notice publication on the kindergarten review setting.

#### Scenario: Review enabled
- **WHEN** a teacher or administrator submits an immediate or scheduled notice
- **THEN** parents cannot see it until approval and any scheduled time has arrived

#### Scenario: Review disabled or legacy publication
- **WHEN** review is disabled for a new submission or the notice was already published
- **THEN** publication follows the requested time without retrospective review

### Requirement: Principal resolution
The system SHALL restrict conflict resolution to authorized administrators and retain the original leave and attendance, reviewer, time, reason and outcome for each day.

#### Scenario: Confirmed arrival on one day
- **WHEN** the principal chooses present with a nonblank reason for a conflicting day
- **THEN** only that day counts as present across overview, detail, dashboard and export

#### Scenario: Keep leave
- **WHEN** the principal chooses leave with a reason
- **THEN** leave remains counted and the day leaves the unresolved list

#### Scenario: Invalid submission
- **WHEN** the caller lacks resolution permission, submits no reason, references another kindergarten or submits a resolved day again
- **THEN** the system rejects the write without changing attendance
