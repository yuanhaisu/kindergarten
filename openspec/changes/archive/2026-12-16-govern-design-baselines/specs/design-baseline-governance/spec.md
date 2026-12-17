## ADDED Requirements

### Requirement: Independent evidence and decisions
The system SHALL keep candidate and approved revisions separate and distinguish design, implementation, interaction and evidence findings without granting release acceptance.

#### Scenario: Changed build
- **WHEN** a build changes but a page remains unchanged
- **THEN** old evidence retains its original identity and cannot certify the new build or prove a visual regression

#### Scenario: Candidate after approval
- **WHEN** a tested revision is registered without approval
- **THEN** the previous approval remains authoritative and the candidate is visible separately

### Requirement: Conservative impact analysis
The system SHALL inventory four surfaces and expand the review scope for shared or uncertain changes.

#### Scenario: Multiple faces
- **WHEN** a page serves several targets
- **THEN** every target on that page enters the review scope together

#### Scenario: Shared dependency
- **WHEN** a shared dependency changes or cannot be resolved
- **THEN** all potentially affected surfaces are included and formal gates remain mandatory
