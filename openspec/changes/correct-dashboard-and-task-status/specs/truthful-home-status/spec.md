## ADDED Requirements

### Requirement: Separate pending approvals from daily activity
The dashboard SHALL count only authorized pending leave requests as actionable and show daily activity separately.

#### Scenario: Submitted task already answered
- **WHEN** one task was created today and no leave is pending
- **THEN** the task appears under daily activity without a pending assignment prompt

#### Scenario: Multiple pending requests
- **WHEN** three leave requests are pending
- **THEN** a permitted administrator sees three pending requests regardless of the number of activity categories

### Requirement: Dashboard distinguishes unavailable values
The dashboard SHALL distinguish missing metrics from zero and use only supported time labels.

#### Scenario: No comparative data
- **WHEN** the overview supplies zero attendance and no comparison or task or notice rates
- **THEN** show zero attendance, no comparison and 暂无统计 for missing rates

### Requirement: Parent sees the current response
The home task card SHALL show the teacher response status for the current submission.

#### Scenario: Teacher responded
- **WHEN** submitted_current_period and responded are both true
- **THEN** show 老师已回应 and open the existing detail from 查看回应
