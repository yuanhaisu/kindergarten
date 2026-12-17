## Purpose
保证园方和老师看到可验证的状态。
## ADDED Requirements
### Requirement: Monthly metrics
The dashboard SHALL show the current tenant's monthly published notice read rate and task pending count under the respective read permissions.
#### Scenario: Weighted denominator
- **WHEN** notices have 1/1 and 0/2 readers
- **THEN** show 33.3% and distinguish unavailable rates from zero
#### Scenario: Failed request
- **WHEN** a metric fails to load
- **THEN** show failure independently and keep other successful metrics
### Requirement: Approved leaves by type
The dashboard SHALL count approved requests starting in the last 30 local calendar days by sick, personal or other type without free text.
#### Scenario: Repeated student
- **WHEN** one child has two approved requests and another tenant has one
- **THEN** count two requests for this tenant
### Requirement: Mixed entitlements
The teacher home SHALL distinguish active modules from the expired overall package without changing permissions.
#### Scenario: Boundary
- **WHEN** a module reaches its expiry instant
- **THEN** it no longer appears as in term and other active modules remain visible
