# Classroom API and Capability Contract

This document is the canonical server contract for Classroom Experience slices #291–#295 and the #312 live-class management layer. It complements `docs/classroom-architecture.md` so future human or AI sessions can extend Student, Instructor, coaching, protected Case Study, live roster, and staged-simulation work without reconstructing authorization decisions from code.

## Core model

Classroom organizes the existing collaboration engine rather than duplicating Intake state:

```text
Class
  -> Classroom Participant [0..n]
       -> stable Student class-session capability
       -> optional current Classroom Workspace assignment
            -> existing collaboration_workspaces row
            -> assignment-specific editable workspace capability
```

The classroom tables contain organization, assignment, retention, and authorization metadata. Intake snapshot, optimistic revision, team metadata, and presence remain owned by the existing collaboration tables.

## Capability matrix

| Capability | Purpose | Workspace enumeration | Server persistence |
| --- | --- | --- | --- |
| Instructor class capability | Administer one class, roster, assignments, observation, coaching, and protected teaching resources | Yes, own class only | SHA-256 hash |
| Human Student join code | Admission locator for the normal #312 live path; never edit authority | **No** | normalized code on class row |
| Student class-session capability | Resume one admitted participant and read only that participant's current assignment | **No** | SHA-256 hash |
| Student workspace capability | Edit/sync only the participant's currently assigned collaboration workspace | N/A | SHA-256 alias hash |
| Standalone workspace capability | Existing secret-link collaboration | N/A | SHA-256 hash |

Possession of a capability is authority. Display name is not identity.

Raw capabilities are returned only when created or rotated and are never persisted server-side.

## Endpoints

### Deployment routing invariant

The public endpoint paths documented below are stable API contracts. To stay within the Vercel Hobby Serverless Function budget, `vercel.json` rewrites every `/api/classes/**` path to the single `api/classroom.js` deployment entrypoint. `api/_classroomRouter.js` then delegates to the existing handler factory for that route.

The internal `__classroomRoute` marker is **routing only**. It is not a capability, does not select a class/workspace, and does not weaken the method/authentication/authorization checks inside the delegated handler. Do not recreate one physical `api/classes/**/*.js` wrapper per public route; extend the rewrite/dispatcher mapping and keep `npm run verify:vercel-functions` green instead.


### `POST /api/classes`

Creates a class from a title and the shared **class-creation password** (`classPassword`) and returns:

- public class metadata;
- one raw Instructor capability;
- one human Student join code.

The class password is a gate against anonymous class creation, not an identity. It defaults to `kepnertregoe`, is compared trimmed and case-insensitively in constant time, and can be overridden server-side with `INTAKE_CLASS_CREATION_PASSWORD`. A wrong or missing password returns **403** `{ code: "class-password-invalid" }` and creates nothing. The browser never stores it.

Class expiry uses `CLASS_EXPIRY_DAYS` when set to a positive integer, otherwise 30 days.

### Rate limits on unauthenticated endpoints

`api/_rateLimit.js` applies fixed-window limits keyed by a SHA-256 hash of the client address (raw addresses are never stored; counters live in `intake_rate_limits`). Exceeding a limit returns **429** `{ code: "rate-limited" }` with `Retry-After`.

| Endpoint | Policy | Limit |
| --- | --- | --- |
| `POST /api/classes` | `class-create` | 20 per hour per address (wrong-password attempts count) |
| `POST /api/classes/admit` | `class-admit` | 150 per 10 minutes per address — sized so a whole class (≈22 Students plus re-joins) behind one school address is never blocked |
| `POST /api/workspaces` | `workspace-create` | 60 per hour per address |
| `POST /api/classes/transfer` | `instructor-transfer` | 20 per hour per address |

Rate limiting is best-effort: if the limiter cannot reach the database the request continues (it would then fail on its own database work). The class password is always enforced.

### `GET /api/classes`

Requires the Instructor capability in `Authorization: Bearer ...`.

Returns only that class's public metadata.

### `PATCH /api/classes`

Requires the Instructor capability.

Supported actions:

- `rotate-instructor`
- `set-joins` with a boolean `enabled` — pauses or resumes new Student admission; Students already in the class are unaffected
- `create-transfer` — issues a one-time Instructor device-transfer code (see below)

Instructor rotation replaces the stored hash and returns only the newly generated raw Instructor capability.

### Instructor device transfer (#342)

Moves a running class to another Instructor device without an administrator.

1. On the device that currently manages the class, `PATCH /api/classes` `{ "action": "create-transfer" }` (Instructor capability) returns `{ transferCode: "XXXX-XXXX-XXXX", expiresAt }`. The code is 12 characters from the unambiguous join-code alphabet (60 bits), stored only as a namespaced SHA-256 hash in `classroom_classes.instructor_transfer_hash`, valid for 10 minutes. Creating another code replaces the previous one. No credential is returned.
2. On the new device, `POST /api/classes/transfer` `{ "transferCode": "..." }` (no bearer; rate-limited, see above). One atomic `UPDATE` consumes the code and installs a fresh Instructor capability hash, so the previous device's capability stops working immediately. The response is `{ class, instructorToken, joinCode }`. Unknown, used, or expired codes all return **404** `{ code: "transfer-invalid" }`; malformed codes return 400.

This is **not** the reusable "Instructor access code" form removed by #328: a code can only be minted by the device that is already authorized, works once, and expires quickly. It does not help recover a lost device — that remains an Administration / Maintenance action (`rotate-instructor` in `docs/admin-maintenance.md`).

### `DELETE /api/classes`

Requires the Instructor capability.

Revokes the class, disables new joins, revokes classroom assignments, and expires all underlying classroom collaboration workspaces immediately.

### `GET /api/classes/workspaces`

Requires the Instructor capability.

Returns workspace metadata only for the represented class. It never returns Student workspace capabilities, assignment hashes, or another class's records.

Since #343 each workspace also carries its collaboration `revision`, `hasWork` (the revision has moved past the revision the last Case Study load produced, or past 1 when nothing was loaded — i.e. Students have saved work), and `caseStudy` (`{ id, name, mode, assignedAt }` of the last Instructor load, or `null`).

### `POST /api/classes/workspaces`

Requires the Instructor capability.

Request fields:

- `kind: "individual" | "group"`
- human-facing `label`
- optional initial Intake `snapshot`

The underlying collaboration workspace receives the class's exact absolute expiry, so classroom data cannot outlive the class.

The response returns public workspace metadata only. The randomly generated primary collaboration capability used to create the underlying row is intentionally not returned.

The classroom `label` may be up to 120 characters; the underlying collaboration `team_name` (shown to Students) is truncated to 80.

### `PATCH /api/classes/workspaces`

Requires the Instructor capability. Body: `workspaceId` (public UUID) and `label`. Renames the classroom workspace and the collaboration team name. Another class's workspace returns 404.

### `DELETE /api/classes/workspaces`

Requires the Instructor capability. Body: `workspaceId`. Removes an **empty** workspace: while any live Student is assigned it returns **409** `{ code: "workspace-occupied" }` — the check is part of the same `UPDATE`, so a racing assignment cannot leave a Student on a removed workspace. Removal revokes the classroom workspace, expires its collaboration workspace, and revokes every edit capability for it. Rows remain until Administration purges the class; historical debrief checkpoints for it stay viewable.

### Student client consumption

The current Student flow is:

1. the browser sends display name + human join code to `POST /api/classes/admit`;
2. the human join code is discarded after admission;
3. the browser persists only the high-entropy `studentSessionToken` plus public class/participant/assignment context;
4. an unassigned Student stays in Waiting and does not connect collaboration;
5. the browser polls only `GET /api/classes/student` with the class-session capability;
6. while assigned, it exchanges that class-session capability at `POST /api/classes/student/access` for the current assignment-specific editable workspace capability;
7. that workspace capability is kept **memory-only** and is never written into the Student resume envelope or `?workspace=` URL;
8. on reload or assignment change, the browser reacquires fresh current-workspace access from the server;
9. on reassignment or unassign, the old collaboration session is left before destination/current access is obtained.

This means same-device live resume survives team movement without persisting stale team authority. The server remains authoritative for assignment revision and revokes the old workspace alias before the Student receives destination access.

Classroom mode disables Standalone collaboration-link copying/leaving semantics so the Student controller owns resume, automatic reassignment, Waiting, and Leave-class lifecycle.

### `GET /api/classes/observe?workspaceId=<public-workspace-id>`

Requires the Instructor class capability in `Authorization: Bearer ...`.

The `workspaceId` query value is the non-secret public classroom workspace UUID returned by the instructor-only workspace list. The server first proves that the Instructor capability owns the class and that the requested workspace belongs to that same active class. Only then does it resolve the internal collaboration workspace ID server-side.

The response contains:

- public class metadata;
- public classroom workspace metadata;
- current Intake snapshot and revision;
- collaboration team label;
- recent participant presence/activity;
- workspace expiry/update timestamps.

It returns **no Student workspace capability and no editable alias**. The endpoint is GET-only. Student workspace capabilities, human Student join codes, Student class-session capabilities, and Instructor credentials for another class cannot use it.

This is the canonical read-only observation path for #293. The browser polls this endpoint with the Instructor class capability; it must not call editable `/api/workspaces/session` or `/api/workspaces/presence` as an observer.

## Coaching feedback channel (#294)

Coaching is independent from the collaboration snapshot/revision stream.

### `GET /api/classes/debrief`

Requires the Instructor class capability in `Authorization: Bearer ...`.

This is the #319 class-scoped **derived comparison read**. It composes existing authorized sources rather than introducing a second snapshot store:

- class workspace metadata/activity from the Instructor workspace list;
- current live collaboration snapshots/revisions read server-side through the same already-authorized observer repository path;
- current non-completed staged exercise readiness and current-stage immutable checkpoint evidence when such an exercise exists;
- existing Instructor coaching rows;
- universal Intake target projection from `src/intakeTargets.js`.

The response is comparison-safe rather than a bulk raw-snapshot API. Per workspace it may include activity/readiness metadata, current/checkpoint workspace revision metadata, projected target evidence/fingerprints, and compact coaching status/change metadata. It deliberately omits:

- raw live snapshot objects;
- raw checkpoint snapshot objects;
- coaching notes;
- internal database/workspace IDs;
- Instructor/Student/join/assignment/collaboration capabilities;
- any writable authority.

The endpoint is GET-only, private/no-store/no-referrer, and does not write Intake, coaching, exercise, collaboration, or comparison state. Student class-session, Student workspace, assignment, human join-code, legacy collaboration, and unrelated Instructor capabilities cannot enumerate or read the class comparison.

A staged exercise is optional. If the represented class has no current non-completed exercise, the endpoint still returns current-live target comparison and simply omits staged readiness/checkpoint context. #319 does not silently select a historical completed exercise; any future historical-exercise selector must be an explicit separately authorized product contract.

Dynamic target families remain workspace-local. For `possible-cause`, the aggregate returns each team's own projected collection and never pairs independent causes across teams by list position, text similarity, or coincidental instance ID.

### `GET /api/classes/coaching?workspaceId=<public-workspace-id>`

Requires the Instructor class capability. Returns coaching records for exactly one workspace in the represented class.

### `PUT /api/classes/coaching?workspaceId=<public-workspace-id>`

Requires the Instructor class capability. Body:

- `targetId` — stable target ID from the client coaching registry;
- `status` — `meets-standard` or `needs-improvement`;
- optional `note` (maximum 2000 characters);
- positive `reviewedWorkspaceRevision`;
- versioned `reviewedFieldFingerprint` such as `v1-0123456789abcdef`.

Creating a target starts `feedbackRevision` at 1. Updating the same class/workspace/target increments only that feedback record's revision.

### `DELETE /api/classes/coaching?workspaceId=<public-workspace-id>`

Requires the Instructor class capability and `targetId` in the body. Clearing feedback deletes only the coaching record.

### `GET /api/classes/coaching/student`

Requires the Student's issued classroom workspace capability. The server resolves membership from that capability hash; there is no workspace selector or enumeration operation. Students have no coaching write method.

The current product has no stable named Instructor account, so class Instructor authority is the reviewer context for #294. A rotating bearer-token hash is not stored as fake human identity.

Each record stores both the Student workspace revision visible when reviewed and a field-specific versioned fingerprint. The fingerprint is the primary evidence for **changed since review**, so unrelated edits elsewhere in the Intake do not stale every feedback record.

## Protected Case Study delivery (#295)

Protected Case Studies do not use the public template manifest and require an active Classroom capability before metadata or payload is returned.

### `GET /api/classes/case-studies`

Requires the Instructor class capability. Returns the protected Case Study catalog for the represented class context. Catalog entries contain only `id`, `name`, `description`, `templateKind`, and `supportedModes`; they do **not** contain `state`.

### `POST /api/classes/case-studies`

Requires the Instructor class capability. Body:

- `caseStudyId`

Returns the full protected Case Study record only after class authorization. Case selection belongs in the JSON body, never a URL/query string.

### `GET /api/classes/case-studies/student`

Requires the Student's issued classroom workspace capability. The server resolves active membership through `getStudentContext()`. It accepts no workspace selector and does not accept a legacy Standalone collaboration capability as substitute authority.

Returns the metadata-only protected catalog. Staged Case Studies (those with a `simulation`) are omitted: Students receive them only through the staged exercise endpoint.

### `POST /api/classes/case-studies/student`

Uses the same Student membership authorization and accepts `caseStudyId` in the JSON body. On success it returns the full protected record for client-side projection through the canonical mode rules.

### `POST /api/classes/case-studies/assign` (#343)

Requires the Instructor class capability. Loads a protected Case Study into class workspaces so Students start from it without opening the drawer or knowing the mode password. Body:

- `caseStudyId`;
- `mode` — the starting point (`intake`, `is-is-not`, `dc`, `full`), one of the Case Study's `supportedModes`;
- `targets` — `"all"` (every live workspace in the class) or `[{ workspaceId }]` (up to 60);
- `replaceExisting` (optional, default false) — when true, every target must be `{ workspaceId, expectedRevision }` and `"all"` is rejected.

The server projects the protected source through the canonical mode rules (`projectTemplateState`, Case Study kind: earlier starting points omit causes, actions, and the historical resolution) and writes it as the next collaboration revision of each workspace in one statement. The workspace's current `meta.intakeMode` lens is kept, as the drawer does. Students receive it on their next poll like any teammate's save; a Student with an unsaved local edit gets the usual collaboration conflict and recovery copy.

Each target reports one result `{ workspaceId, label, status, revision }`:

| `status` | Meaning |
| --- | --- |
| `loaded` | Written; `revision` is the new revision. |
| `has-work` | Not written because Students have saved work (`revision` ≠ last-load baseline). Resend with `replaceExisting: true` and this `revision` only after the Instructor confirms. |
| `changed` | `replaceExisting` was sent but the workspace moved past the confirmed `expectedRevision`; nothing was written. |
| `not-found` | Not a live workspace of this class (another class's workspace is indistinguishable from a missing one). |

Refusals: **409** `{ code: "staged-exercise-only" }` when the Case Study has a staged `simulation` or this class has (or had) a staged exercise for it — the same anti-bypass rule as the Student payload endpoint; **409** `{ code: "exercise-active" }` while any staged exercise in the class is not completed; **409** `{ code: "no-workspaces" }` for `"all"` with no workspaces; 400 for an unsupported mode or malformed targets; 404 for an unknown Case Study or class.

The loaded Case Study ID, name, mode, timestamp, and resulting revision are recorded on `classroom_workspaces` (classroom schema v3). This is Classroom metadata, never Intake state.

All protected Case Study responses use `Cache-Control: no-store` and `Referrer-Policy: no-referrer`.

The existing rotating Case Study mode password remains an instructional progression control in the Student drawer; it is not sent to or trusted by the server for authorization. An authorized client can request the raw Case Study payload directly, which is intentional: Classroom capability is the confidentiality boundary.

The build produces two generated resources:

- `src/templates.manifest.js` — public Standard Templates only (plus the TEMPORARY Standalone Case Study allowlist in `scripts/standalone-public-case-studies.mjs`);
- `api/protected-case-studies.manifest.js` — server-only Case Study metadata and payloads.

Authored `templates/*.json` files are excluded from Vercel uploads. Production functions consume the committed server-only manifest, while GitHub CI continues to validate all authored JSON and generated-file freshness.
## Staged exercise orchestration (#313)

#313 adds class-level exercise orchestration without changing collaboration authority.

### `POST /api/classes/exercise`

Requires the Instructor class capability.

Body:
- `caseStudyId` for a protected Case Study carrying an explicit server-only `simulation` definition.

Creates the represented class's draft exercise when no non-completed exercise exists. The exercise pins the normalized simulation version plus canonical SHA-256 definition fingerprint. Repeating the same selection returns the existing exercise; selecting a different case while another exercise is open conflicts.

### `GET /api/classes/exercise`

Requires the Instructor class capability.

Returns only the represented class's current non-completed exercise plus:
- complete Instructor-authorized staged definition;
- optional-content releases;
- workspace readiness/progress state;
- **metadata only** for current-stage immutable debrief checkpoints: workspace identity, captured workspace revision, stage, and capture time.

Normal exercise reads never include checkpoint snapshot bytes. Every read fails closed if the pinned simulation version/fingerprint no longer matches the current protected definition.

### `GET /api/classes/exercise/checkpoint?workspaceId=<public UUID>`

Requires the Instructor class capability.

This is the explicit, read-only path for inspecting one immutable checkpoint during the represented exercise's current debrief stage. The server re-resolves the Instructor's current class/exercise, validates the pinned staged definition, scopes the requested workspace to that class/stage, and returns only that workspace's captured checkpoint snapshot plus its captured collaboration revision.

Security/behavior rules:
- Student class-session, workspace-edit, assignment, human join-code, or unrelated Instructor authority does not grant checkpoint access;
- the endpoint is GET-only and never mints Student workspace authority;
- reading a checkpoint never writes, restores, merges, or replaces the live collaboration snapshot;
- checkpoint snapshot bytes are fetched only after an explicit Instructor inspection action and remain outside normal exercise state, Intake persistence/export/summary, and browser resume state;
- returning to current live Intake uses the existing Instructor observer endpoint rather than treating the checkpoint as collaboration state.

### `PATCH /api/classes/exercise`

Requires the Instructor class capability and positive `expectedRevision`.

Supported actions:
- `start`;
- `pause`;
- `resume`;
- `release-content` with current-stage optional `contentId`;
- `begin-debrief`;
- `advance`;
- `complete`.

Lifecycle changes use optimistic `exercise_revision`. Optional-content replay is idempotent; a stale request for a different release conflicts. `begin-debrief` captures immutable class/workspace-scoped snapshot/revision checkpoints before later live changes. Stage ordering comes from the pinned staged definition, never client-provided next-stage IDs.

`begin-debrief` also applies the current stage's authored `defaultDebriefEditPolicy`. During debrief, Instructor action `set-editing` with boolean `enabled` provides an explicit revision-safe freeze/unfreeze override. Pause/Resume preserve the current editing policy; pause is not synonymous with freeze.

### Server-enforced Student editing lock

For an active `classroom-student` workspace alias, `PUT /api/workspaces/session` enforces the current exercise's `student_editing_enabled` before any collaboration snapshot revision mutation.

When editing is frozen:
- the response is **423 Locked**;
- body includes stable `code: "classroom-editing-locked"` plus current exercise context;
- snapshot and collaboration revision remain unchanged;
- GET workspace reads remain available;
- presence, Instructor observation/coaching, Student exercise reads, and readiness are not blocked.

The production mutation repeats the freeze predicate atomically inside the SQL UPDATE, rather than relying only on a preflight policy lookup. This closes the race where an Instructor freezes between a Student's permission check and snapshot write.

Primary/Standalone collaboration tokens bypass Classroom policy entirely. Classroom classes with no current staged exercise remain writable. Current live-participant `classroom-student` aliases are covered.

Exercise responses now expose `editFreezeEnforced: true` and the authoritative `studentEditingEnabled` value.

### `GET /api/classes/exercise/student`

Requires the stable Student **class-session** capability, not a workspace edit capability or human join code.

Returns:
- represented public class/participant/current assignment context;
- public exercise identity/status/phase/revision;
- current Student-visible stage title/objective;
- cumulative released Student content through the current stage;
- represented workspace readiness when assigned.

It never returns future-stage metadata, Instructor content/IDs, complete Case Study `state`, another workspace's readiness, or workspace enumeration. Waiting Students can read the current class release safely.

### `PUT /api/classes/exercise/student/ready`

Requires the Student class-session capability.

Body:
- `ready: boolean`.

When setting Ready, the server resolves the participant's current assigned workspace and records the collaboration revision observed server-side. Waiting is rejected. A reassignment race conflicts rather than attaching readiness to the old workspace.

### `GET /api/classes/exercise/student/asset` and `GET /api/classes/exercise/asset` (#316)

Protected staged images and document pages. Query: `assetId` and, for a document page, `page`. The Student route requires the Student class-session capability and serves only representations referenced by the cumulative release through the current stage; the Instructor route requires the class Instructor capability and serves representations referenced by the class's current exercise definition. Every other request after authentication is the same `404 { error: "Asset not found." }`. Responses carry raw image bytes with `no-store`, `no-referrer`, and `nosniff`. Full contract: `docs/classroom-protected-assets.md`.

### Protected full-payload interaction

A Case Study with a `simulation` is never listed by Student `GET /api/classes/case-studies/student` and its complete payload is always refused by Student `POST` (409), whether or not an exercise exists (#317). When a class has a staged exercise record for Case Study X, Student `POST /api/classes/case-studies/student` must not return X's complete protected payload. The Student must use the staged exercise endpoint instead. This block remains after exercise completion; completing a simulation is not an implicit exemplar/model-answer release. Instructor full protected access remains class-scoped and unchanged, and unrelated protected resources keep their existing behavior.

All exercise responses are private/no-store/no-referrer. Exercise state, releases, readiness, and checkpoints remain outside Intake serialization and collaboration revision state.

## Individual and group semantics

### Individual

Instructor assignment binds an individual workspace to one participant UUID. A second participant cannot be assigned to that occupied individual workspace until the first assignment is changed or removed.

The Student receives a fresh assignment-specific editable workspace capability only after the server confirms the participant's current assignment.

### Group

Multiple participant UUIDs may be assigned to the same group workspace. Each participant receives a distinct assignment-specific workspace capability while all synchronize the same underlying collaboration workspace.

## Editable workspace aliases

`collaboration_workspace_capabilities` maps alternate token hashes to existing collaboration workspaces.

The collaboration read/write handlers resolve only explicitly edit-capable alias kinds. The Classroom model permits:

```text
classroom-student
```

This prevents a future `classroom-observer` token from accidentally inheriting PUT/PATCH access. Instructor observation in #293 must use a separate read-only server path.

## Neon schema

The current Classroom persistence model uses:

- `collaboration_workspace_capabilities`
- `classroom_classes`
- `classroom_workspaces`
- `classroom_participants`
- `classroom_coaching_feedback`

The participant record is class-scoped and carries the current optional workspace assignment, monotonic `assignment_revision`, Student class-session capability hash, and current assignment-specific workspace-access hash. A participant may therefore exist safely in Waiting with no workspace authority.

Live assignment does not copy or merge collaboration snapshots; `classroom_workspaces` points at the existing collaboration workspace that owns snapshot/revision/presence state. #328 explicitly removes the pre-production `student_join_token_hash`, workspace claim-token hash, and `classroom_memberships` compatibility schema during repository initialization.

Database foreign keys and handler authorization jointly enforce class/workspace isolation. Existing collaboration tables and Standalone secret links remain valid.

#313 adds the following persistence primitives beneath the exercise HTTP/UI layers:

- `classroom_exercises` — class-scoped exercise run with protected Case Study ID, pinned simulation version + definition fingerprint, status/stage/phase, optimistic `exercise_revision`, editing-policy state, timestamps, and owning-class expiry;
- `classroom_exercise_releases` — idempotent optional-content release records;
- `classroom_exercise_workspace_state` — workspace-scoped Ready state and workspace-revision evidence;
- `classroom_exercise_checkpoints` — immutable exercise/stage/workspace snapshot + revision evidence captured for debrief.

At most one non-completed exercise exists per class in the initial model. Exercise mutation is optimistic-revision protected; replaying an already-recorded optional release does not advance revision. Ready state follows the workspace, not the participant, and checkpoint rows are first-write-wins. All repository access is class/workspace scoped and bounded by the class expiry.

No classroom credential is stored in browser Intake state.

## Rotation and revocation

| Action | Future joins | Existing Student workspace capability |
| --- | --- | --- |
| Disable joins | Stops | Remains valid until assignment/class authority changes |
| Reassign / unassign Student | Admission unaffected | Previous assignment capability is revoked before assignment changes |
| Rotate Instructor (Admin) or redeem a device-transfer code | Unchanged | Remains valid; the previous Instructor capability stops working |
| Remove an empty workspace | Unchanged | Its edit capabilities are revoked (no Student can be assigned to it) |
| Revoke class | Stops | Invalidated by class/workspace revocation |

## Security invariants

- Human Student join code is admission-only and cannot enumerate workspaces.
- Student class-session authority can read only the represented participant's own assignment/session state.
- Cross-class participant/workspace assignment requests fail without changing the represented participant.
- Instructor listing is class-scoped.
- Raw capabilities are never persisted or logged.
- Capability-bearing/private responses are `no-store` and `no-referrer`.
- Classroom workspaces cannot outlive class retention.
- Read-only Instructor observation must not use editable workspace aliases.
- Coaching writes must not call the collaboration snapshot update path or increment Student Intake revisions.
- Student workspace capabilities may read coaching only for their resolved live-participant assignment and never write coaching.
- Existing Standalone collaboration remains unchanged.
- Case Study unlock passwords are unrelated to classroom authorization.
- Protected Case Study catalogs/payloads require Instructor-class or Student-membership authorization and are never returned to Standalone.
- Protected Case Study IDs/names/payloads must be absent from public browser assets; authored `templates/*.json` files must remain excluded from Vercel deployment.
- Protected Case Study selection uses authenticated POST bodies rather than query strings.
- An Instructor Case Study load never replaces Student work without an explicit `replaceExisting` naming the exact revision the Instructor confirmed, and never bypasses staged-exercise delivery.

## Tests and cold restart

`tests/classroom-api.unit.test.mjs` exercises the core classroom authorization matrix using deterministic in-memory repositories from `tests/helpers/classroom-test-repositories.mjs`. `tests/protectedCaseStudies.api.test.mjs` covers protected Case Study Instructor/Student authorization, metadata-only catalogs, unrelated-capability rejection, POST payload delivery, and private response headers.

The repository test-change guard treats `api/` as runtime code, so future server changes require test changes.

For current execution state, read `STATUS.md`.


## #312 live-class management contract

The next-generation live-class contract is defined in `docs/classroom-live-management.md`.

Key direction:
- the human-facing join code is an admission locator, not a workspace bearer capability;
- admitted Students receive a stable high-entropy **class-session** capability;
- Students may exist in a waiting/unassigned state;
- Instructor assignment/reassignment is server-authoritative;
- editable workspace capabilities are assignment-specific and revoked on move/unassign;
- the Student class-session capability is never accepted by collaboration edit endpoints;
- destination workspace state wins on reassignment; no automatic Intake merge occurs.

Implemented Student live-class endpoints are `POST /api/classes/admit`, `GET/PATCH /api/classes/participants`, `GET /api/classes/student`, and `POST /api/classes/student/access`. #328 removes the former two-code `POST /api/classes/join` route entirely.

Student client semantics:
- Student entry is one human class code + display name;
- Waiting retains the class-session capability but holds no collaboration edit authority;
- assignment-specific workspace tokens are memory-only and reacquired on reload/move;
- assignment revision changes trigger old-workspace disconnect before destination access;
- destination snapshot is loaded as authoritative; no old-team/local Intake merge occurs;
- unassign returns the Student to Waiting without requiring another human join code;
- terminal class-session failure clears the invalid session and restores pre-class local recovery where available;
- real-browser coverage proves Waiting -> Team Alpha -> same-device resume -> Team Beta -> Waiting and verifies stale Alpha/Beta workspace tokens return 404 after move/unassign.

Assignment semantics:
- `PATCH /api/classes/participants` is Instructor-only and accepts `participantId` plus a same-class `workspaceId`, or `workspaceId: null` to return the Student to waiting;
- assign/reassign/unassign increments `assignmentRevision` exactly when the assignment changes;
- repeating the same assignment is idempotent and does not increment the revision;
- the previous assignment-specific edit capability is revoked before assignment metadata changes;
- stale presence is removed from the old workspace by internal workspace ID after revocation;
- cross-class destinations are rejected without changing the participant assignment;
- individual workspaces remain single-participant;
- no assignment operation reads, copies, or merges Intake snapshots;
- the Student must exchange the stable class-session capability for a fresh destination workspace token after an assignment change;
- a live Student coaching/protected-resource context is valid only while the stored workspace-access hash also resolves to an active, unrevoked `classroom-student` collaboration alias.
