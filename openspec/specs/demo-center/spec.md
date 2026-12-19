# demo-center Specification

## Purpose
Provide repeatable rehearsals for an isolated kindergarten while preserving linked identities and human changes.

## Requirements

### Requirement: Isolated preparation
The demo build SHALL allow the designated platform operator to prepare only the enrolled demo school, preserve existing identities and serialize writes.
#### Scenario: Wrong database
- **WHEN** the connected database lacks the dedicated marker
- **THEN** no demo operation may write
#### Scenario: Active presentation
- **WHEN** an operator refreshes or restores while presenting
- **THEN** the server rejects the write
#### Scenario: Completed rehearsal
- **WHEN** a scenario is consumed and the operator restores it
- **THEN** a fresh pending example is prepared without deleting manual history
