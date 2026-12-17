## ADDED Requirements

### Requirement: Incremental design review
The PR check SHALL separate source and dependency drift from structural and integrity failures.

#### Scenario: Accepted implementation changes
- **WHEN** a tracked page changes with valid historical bindings
- **THEN** the PR reports the affected object without changing acceptance or requiring a new external review

#### Scenario: Evidence is damaged
- **WHEN** a required archived manifest is missing, corrupted or bound to a different route
- **THEN** the PR check fails even if the implementation also changed

### Requirement: Strict design release check
The release check SHALL require the existing final checks for both mini programs.

#### Scenario: Incomplete build evidence
- **WHEN** either final check fails or cannot run
- **THEN** the combined release check exits unsuccessfully regardless of PR results
