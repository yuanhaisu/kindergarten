## ADDED Requirements

### Requirement: Taoyuan sample
The local demo SHALL keep the taoyuan template independent from standard and link and preserve the first seven completed attendance dates used in its story.

#### Scenario: First preparation
- **WHEN** the isolated taoyuan school prepares its data for the first time
- **THEN** it receives seven ordered individual observations on completed school days for the first child and a full-day leave request from the second child's own family

#### Scenario: Another family reads the story
- **WHEN** the second family requests an individual story of the first child
- **THEN** the parent portal denies access

#### Scenario: Rehearsal
- **WHEN** the operator repeats preparation
- **THEN** existing stories are neither moved nor duplicated and the pending map activity stays available until consumed

### Requirement: Rehearsal samples
The taoyuan template SHALL append two classes of private and shared observations with a monthly pair of private family submissions, without changing existing audiences or delivering external messages.

#### Scenario: A first preparation
- **WHEN** both classes have three qualifying completed weeks in the recent attendance window
- **THEN** preparation adds three shared records per class, three individual records per selected child and two synthetic illustrations that remain unconfirmed

#### Scenario: Incorrect attendance or an incomplete ledger
- **WHEN** no valid timeline is possible or a required set of slots is partially registered
- **THEN** preparation rejects the batch atomically without backdating enrollment or inventing new attendance for an occupied date

#### Scenario: Teacher confirms an illustration
- **WHEN** a teacher assigns the illustrated child through the existing growth editor
- **THEN** the preview counts only that child's parent-readable artwork and removes it from the count after the assignment is revoked

#### Scenario: A reply changes the monthly summary
- **WHEN** the teacher replies to the first class submission
- **THEN** its pending count decreases by one, the second class is unaffected and another family cannot read the private response

#### Scenario: Repeated setup
- **WHEN** the same month is prepared again
- **THEN** existing tasks, submissions, responses and observations keep their IDs and manual changes while a new month may add its own task pair

### Requirement: Isolated local portrait rehearsal
The portrait template SHALL use a separate loopback deployment and reviewed fictional media. It SHALL preserve the original taoyuan workspace and require the existing manual tagging rules.

#### Scenario: Prepare the portrait timeline twice
- **WHEN** the operator prepares the isolated school twice
- **THEN** twelve illustrated targeted logs and three text-only class notes keep their identifiers, authors and recipients without generating consent or photo confirmations

#### Scenario: A reviewed group is only partially tagged
- **WHEN** a portrait teacher confirms a subset of children in a reviewed group, including just one child
- **THEN** the local demo keeps the addressed text and the teacher's original, hides the group and its thumbnail from family feeds, details and growth albums, and excludes it from photo counts
- **AND** the workbench reports the incomplete cast until it is corrected or cleared, including on installations that already contain this state

#### Scenario: A portrait installation starts after a source update
- **WHEN** the operator starts the stopped local portrait installation using the updated launcher
- **THEN** the launcher rebuilds the local API with the same rehearsal rules as the check and stops on build failure, preserving the previous binary and enrollment

#### Scenario: Verify classroom and family visibility
- **WHEN** publishing teachers confirm the full set of depicted students through the growth editor
- **THEN** the parent feed shows only eligible single-child pictures for the current child and removes them on revocation
- **AND** a teacher response changes the school task summary without changing participation

#### Scenario: Distinguish storage from parent access
- **WHEN** a portrait workspace is inspected
- **THEN** the operator sees aggregate coverage for the first 20 growth posts per enrolled fixture child under their primary parent, including unverified bindings and separate counts for the six focal children
- **AND** missing coverage is explicitly flagged even while maintenance locking remains available, without exposing family posts or image locations

### Requirement: Local portrait safety and identity
The portrait preview SHALL keep single-school protection, require the reviewed synthetic media bundle and disable external providers and scheduled deliveries. A dedicated roster SHALL use the formal onboarding and per-garden role preregistration services. All application and release gates stay authoritative.

#### Scenario: An existing shared rehearsal is inspected
- **WHEN** a previous shared installation is opened
- **THEN** its identities remain unchanged and it is explicitly reported as local legacy content without dedicated acceptance

#### Scenario: A dedicated pair is unavailable
- **WHEN** a new dedicated rehearsal has no verified open pair
- **THEN** registration and business availability are shown separately and no simulated sign-in or public release is granted

#### Scenario: Unsafe runtime
- **WHEN** the local binary receives non-loopback service endpoints, external credentials, a foreign database or a missing or mismatched portrait package
- **THEN** it refuses startup before serving traffic

### Requirement: Reusable portrait rehearsal
The workbench SHALL distinguish maintenance, household feed coverage, asset readiness, and real client verification. The operator SHALL be able to preserve existing household responses while restoring a reply opportunity and refreshing unchanged sample text.

#### Scenario: A completed demonstration
- **WHEN** the operator confirms restoration with the current revision after ending the presentation
- **THEN** one scoped pending response is provided without removing a prior response, assignment, consent or binding

#### Scenario: Existing content is upgraded
- **WHEN** a reviewed optional solo scene is added and unchanged original captions are corrected
- **THEN** only missing synthetic slots and eligible original captions are affected, edited records are preserved and photos remain subject to teacher confirmation and the parent visibility rules

#### Scenario: Repeated preparation across classes
- **WHEN** preparation repeats for the same school day
- **THEN** eligible classes have dated shared observations without duplicate slots, invented future attendance or automatic re-enrollment

#### Scenario: Incorrect actor or stale request
- **WHEN** a different operator, stale revision or active presentation attempts a maintenance operation
- **THEN** the transaction fails without changing sample data or the active presentation

#### Scenario: Practicing a story without a phone
- **WHEN** the operator opens the local illustrated rehearsal after the roster and published set are checked
- **THEN** it displays only the reviewed fictional source bundle, ordered captions and complete depicted child lists, never private submissions or user edits, and preserves the separate family consent and device checks

#### Scenario: Fast action feedback
- **WHEN** a local action other than prepare or explicit check completes
- **THEN** the operator sees the updated task state without a stale claim about household visibility and can request a fresh full check

#### Scenario: Reopening a leave rehearsal
- **WHEN** the operator restores a consumed dedicated case
- **THEN** the next eligible family gets one whole-day request within the enrolled school year, without overlap, and an edited, attached, or unregistered request is never selected or withdrawn
- **AND** only a previously registered unedited and expired request of the current package may be withdrawn on explicit recovery, with its history retained

#### Scenario: Revisiting a school day
- **WHEN** morning arrivals were generated and preparation runs again after the child's scheduled departure
- **THEN** only the untouched linked arrival, health record, drop-off and still matching approved guardian may produce that departure, with no conflicting leave or manual handoff

#### Scenario: New month
- **WHEN** a class has a completed teaching day with attendance but no published class post in that month
- **THEN** the sample can add one authored monthly observation without retiming the illustrated sequence, replacing an existing lesson or enabling calendar synchronization

#### Scenario: Controlled installation
- **WHEN** a second school, mismatched Compose owner, or unexpired presentation lock is detected
- **THEN** installation stops before schema migration and seeding
- **AND** local operator routes cannot onboard another school or register real miniapps

#### Scenario: Independent rehearsal and offline book
- **WHEN** a new named local rehearsal is installed
- **THEN** the baseline credentials and database remain separate, and only reviewed synthetic media and source captions can be exported for offline rehearsal

#### Scenario: Recoverable installation
- **WHEN** an installed workspace lacks a local login file, initial enrollment failed, or another active preview shares the same web build
- **THEN** maintenance cannot fabricate a replacement login, copy an unfinished credential or rebuild the in-use web assets
- **AND** caller settings and working directory are restored on failure
- **AND** a named instance with a missing database key or failed ownership or port checks keeps all existing files and its previous logo state

### Requirement: Independent fictional school scripts
Content authors SHALL be able to create, validate and rehearse an anonymous new school script without cloning application source, copying a tenant or sending personal data.

#### Scenario: Local rehearsal editions
- **WHEN** the author selects reviewed age-appropriate cards and assigns scoped teachers, fictional families, recipients and events
- **THEN** the tool validates the links and produces a versioned local three-duration guide without overwriting the previous edition

#### Scenario: Wrong audience
- **WHEN** a draft mixes school scopes, unrelated family members, teachers from another class or an incomplete group
- **THEN** the tool reports the gap and does not generate a guide or change application data

### Requirement: Offline family activity replay
An operator SHALL be able to rehearse a single fictional follow-up with teacher, family and director perspectives without access to a WeChat account, an installed database or external messages.

#### Scenario: Regenerate a private rehearsal
- **WHEN** a maintainer opts in with the reviewed local portrait pack and logo
- **THEN** an isolated disposable local database runs the official migrations, onboarding, preparation and business services, checking private audience, replies, read state, duplicate protection and aggregate counts
- **AND** a new local edition is written only after successful checks and cleanup, containing only approved synthetic media, authored copy and three sets of task counts

#### Scenario: Rehearse without a network
- **WHEN** a presenter steps through, compares or restarts the local replay
- **THEN** no requests, authentication, delivery or persistent changes occur, the director view contains no family details and the presentation distinguishes local service checks from pending real-device acceptance

#### Scenario: Untrusted inputs
- **WHEN** the media, database scope, trace or expected audience cannot be verified
- **THEN** no new replay is published and no previous edition or running installation is replaced
