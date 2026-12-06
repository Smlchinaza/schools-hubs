# Product Requirements Document

## 1. Document purpose

This PRD describes the product direction and requirements for Schools Hubs, a multi-tenant school management platform focused initially on trusted academic results workflows for Nigerian secondary schools. It is intended to align product, design, engineering, and rollout decisions.

The repository already contains core API, identity, tenant isolation, academic data, results, and workflow foundations. The web application is being built incrementally; requirements below distinguish the first usable results workflow from later product phases.

## 2. Product summary

Schools Hubs helps secondary schools manage academic records and publish accurate results. Staff can organize students, teachers, classes, subjects, terms, and grading rules; enter or import scores; review and approve result batches; and provide students and parents with reliable reports.

The product's primary promise is **result integrity**: scores are validated against school-configured rules, review responsibilities are separated, and meaningful changes are traceable. The experience must also work on mobile devices and tolerate constrained connectivity.

## 3. Problem and opportunity

Many schools rely on paper sheets and spreadsheets that are manually transferred, inconsistently formatted, difficult to validate, and hard to audit. This creates opportunities for transcription mistakes, duplicate or missing scores, slow approval cycles, and disputes after publication.

Schools Hubs provides a structured workflow that preserves school-specific rules while reducing repetitive work. The product should make errors visible before approval, keep authority with school staff, and provide a clear history when a result changes.

## 4. Goals and non-goals

### Product goals

1. Make it practical for school staff to produce accurate, complete, and reviewable student results.
2. Provide school-configurable academic structure and grading rather than hard-coded school assumptions.
3. Ensure result batches have clear ownership, scoped review, approval, and publication states.
4. Protect student data through tenant isolation, role- and assignment-based access, and auditable actions.
5. Support low-bandwidth and mobile-first use, including familiar CSV and Excel workflows.
6. Provide a foundation for student and parent access to published results and report cards.

### Non-goals for the initial release

- Replace a school's full SIS, finance, attendance, learning-management, or admissions platform.
- Automatically publish OCR-generated scores without human review and approval.
- Provide cross-school student rankings or expose one school's records to another.
- Build custom OCR models, advanced analytics, payment collection, or national exam registration exports in the first results release.
- Modify or overwrite a published result without a versioned, authorized correction process.

## 5. Users and primary needs

| User | Primary needs |
|---|---|
| Platform administrator | Onboard schools and support the platform without routine access to student scores. |
| School administrator / principal | Configure school operations, oversee batches, approve and publish results, and resolve exceptions. |
| Exam officer / HOD | Review batches within assigned subjects, classes, and terms; approve or reject with an actionable reason. |
| Subject teacher | Enter or import scores only for assigned subjects, classes, and terms; correct draft data and submit it for review. |
| Form teacher | View results for assigned classes and, in later phases, add class-level remarks and support report delivery. |
| Student | View only their own published results and reports when self-service access is released. |
| Parent / guardian | View published results for linked children when parent access is released. |

## 6. Product scope and phasing

### Phase 1 — Results-management MVP

- School tenant identity, staff roles, authentication, and authorization foundations.
- Academic sessions, terms, classes, class arms, subjects, teacher assignments, and grading schemes.
- Student and teacher roster import.
- Manual score entry and CSV/XLSX score import.
- Draft review, row-level validation feedback, and versioned draft corrections.
- Gate 1 vetting by an assigned Exam Officer or HOD.
- Gate 2 approval by a School Admin, with separation of duties from the uploader.
- Configurable grading, result publication, and downloadable report-card PDF.
- Audit history for sensitive result actions and school-scoped data access.

### Phase 2 — Digitized paper and communication

- Secure image/PDF upload, quarantine and malware scanning, template checks, and OCR extraction.
- Confidence indicators and teacher confirmation for extracted values, especially low-confidence cells.
- SMS notifications and parent portal.
- School billing and subscription workflows.

### Phase 3 — Expansion

- Analytics and trend reporting.
- Transcripts and WAEC/NECO registration exports.
- Improved offline-first workflows.
- Evaluation of custom digit recognition where real usage justifies it.

The phase list is a planning baseline, not a promise that every feature is already implemented. Release scope should be confirmed against operational readiness and user research.

## 7. Core workflows

### 7.1 Staff sign-in and workspace access

1. A staff member signs in using the authentication method enabled for their role.
2. The system resolves their school and role from the authenticated identity; the client cannot choose a tenant by supplying an arbitrary school ID.
3. Available actions and data are restricted to their role and assignment scope.
4. Expired or revoked sessions fail explicitly and require reauthentication.

Staff MFA is required for School Admin and Exam Officer roles per the project security requirements. Student and parent sign-in methods are future-phase decisions.

### 7.2 Academic setup

1. A School Admin creates or imports students, teachers, sessions, terms, classes, class arms, and subjects.
2. The admin creates a grading scheme with score components, maximum scores, weights, and grade boundaries.
3. The admin assigns teachers to a subject, class arm, and term.
4. The admin assigns vetting scopes to an Exam Officer or HOD.
5. Setup errors and duplicate records are reported clearly; existing records are not silently overwritten.

### 7.3 CSV/XLSX result import and draft review

1. A staff member selects an authorized teacher assignment and grading scheme.
2. The staff member selects a CSV or XLSX file. The expected columns are `admission_number` followed by the grading component codes; header matching is case-insensitive.
3. The system validates file structure, row count, component values and maximums, student identity, enrollment, and duplicates.
4. Valid rows are saved in a draft batch. Invalid rows are reported with row/line context and a reason; valid rows remain available even if other rows fail.
5. The staff member reviews student identities and component scores in the draft, searches the list, and corrects mistakes with a required reason.
6. Each accepted correction checks the expected version and creates a version history entry. A stale correction is rejected and the user is asked to reload.
7. When ready, the uploader submits the batch for vetting. The batch cannot be edited using the draft correction operation after it leaves `DRAFT`.

### 7.4 Vetting, approval, and publication

1. An assigned Exam Officer/HOD reviews a batch for correct class, subject, term, and completeness.
2. The vetter approves or rejects the batch. Rejection requires a reason. The uploader cannot vet their own batch.
3. A School Admin reviews batches pending approval and approves or rejects with a reason. The uploader cannot approve their own batch.
4. An approved batch can be published. The system applies the school-configured grading boundaries and makes the published result available to authorized readers.
5. Every transition records the actor, decision, reason where applicable, audit event, and domain event.
6. Published results are immutable through ordinary draft editing. A School Admin correction request includes a reason, proposed score snapshot, and expected result version. A different School Admin approves the review stage and a third actor (distinct from both requester and reviewer) makes the final decision. Final approval atomically applies a new result version and records audit/outbox events; if the expected version is stale, the request closes without changing scores.

### 7.5 Future paper-based import

When OCR becomes available, uploads must be quarantined and scanned before vetting and extraction. Extracted values must retain their raw values and confidence; the teacher confirms the extracted scores before Gate 2. No score may be silently auto-corrected or published directly from OCR.

## 8. Functional requirements

Priority definitions: **P0** is required for the initial usable release; **P1** is important but can follow the core workflow; **P2** is later-phase capability.

| ID | Priority | Requirement |
|---|---|---|
| FR-01 | P0 | A user can authenticate and receive only the permissions associated with their verified role and school. |
| FR-02 | P0 | School data is isolated by tenant; role and assignment scope are checked on every protected operation. |
| FR-03 | P0 | School Admins can manage the academic structure and grading scheme required to enter results. |
| FR-04 | P0 | Authorized staff can import CSV/XLSX scores using the assignment's configured component codes. |
| FR-05 | P0 | Import validation reports actionable errors, identifies affected rows, and preserves valid rows when partial import is allowed. |
| FR-06 | P0 | A valid import creates or adds to the permitted draft batch for that assignment; duplicate student entries are rejected. |
| FR-07 | P0 | Staff can review draft scores and correct entries with a required reason and optimistic version check. |
| FR-08 | P0 | A draft can be submitted to Gate 1 only through a valid workflow transition. |
| FR-09 | P0 | Vetting and approval decisions are restricted to authorized roles and scopes; rejection requires a reason. |
| FR-10 | P0 | The batch uploader cannot vet or approve their own batch. |
| FR-11 | P0 | Result changes and workflow transitions create audit/version records; published data cannot be silently overwritten. |
| FR-12 | P0 | Publication applies the school's grading boundaries and rejects batches that are incomplete or not in an approvable state. |
| FR-13 | P0 | Users receive clear loading, empty, success, and error states and can recover from correctable import errors. |
| FR-14 | P1 | School staff can download a report card PDF for an authorized published result. |
| FR-15 | P1 | Form Teachers can view published results only for their assigned classes and sessions. |
| FR-16 | P2 | OCR extraction shows confidence and flagged cells and requires teacher confirmation before approval. |
| FR-17 | P2 | Students can view only their own published results; parents can view only results for linked children. |
| FR-18 | P2 | The system can notify appropriate users when results are published, using configured channels. |
| FR-19 | P2 | Platform administrators can manage school subscriptions and billing without routine access to student scores. |

## 9. User experience requirements

- Mobile-first responsive layouts; core staff tasks must work at a 360px viewport.
- Use plain language for school staff; show class, subject, term, and grading scheme context prominently during result entry and review.
- Make data state visible: draft, pending vetting, pending approval, approved, and published.
- Keep error messages near the affected row or action, with an actionable next step.
- Never represent a failed API operation as successful; preserve entered work where safe and show retry/reload actions.
- Do not require large client-side libraries to parse files when the server already owns validation and scoring.
- File size and row limits must be communicated before upload and enforced consistently with the API.
- Keyboard navigation, form labels, focus visibility, semantic headings, and sufficient contrast are required.
- Avoid placing student names, scores, or other sensitive values in URLs, analytics events, or unprotected logs.

## 10. Domain and data rules

- A school configures its grading components, maximum scores, weights, and grade boundaries; scoring rules must not be hard-coded.
- A score must be numeric and within its component's allowed range.
- Student admission numbers are school-specific free text, not a globally standardized format.
- A result entry requires an active student enrolled in the assignment's class arm for the assigned academic session.
- Each assignment has at most one draft batch under the current API model; each student appears at most once in that assignment's result set.
- Terms belong to an academic session. Three terms per session is a common supported model, not an assumption to enforce without school configuration.
- Equal totals share a rank when class positions are computed.
- Locale defaults are `en-NG`; timezone defaults to `Africa/Lagos`; currency is NGN where currency is relevant.
- Retain audit and result history. Soft-deleted academic/person records must not erase published results or audit records.

## 11. Security, privacy, and integrity requirements

- Enforce tenant separation in PostgreSQL Row-Level Security and in application-level ownership checks.
- Use least privilege and deny by default. Validate role, school, and record scope server-side; never trust client-supplied ownership.
- Protect authentication with short-lived access tokens, rotating refresh sessions, login rate limits, and MFA for privileged staff roles.
- Record sensitive actions, including approval, rejection, publication, correction, role changes, and exports.
- Keep credentials and secrets out of source control and client bundles.
- Limit access to student information to users with a school and educational need; avoid unnecessary collection and exposure.
- Uploaded files must be validated and scanned before they enter trusted processing or become available to reviewers.
- Use short-lived signed URLs for protected stored files.
- Published-result corrections must be versioned and attributable to a requester and approver.

## 12. Non-functional requirements

| Area | Requirement |
|---|---|
| Reliability | Workflow state changes are conditional, auditable, and safe against concurrent edits and event replay. |
| Performance | Common list and review operations should feel responsive on a mid-range phone and constrained network; establish production SLOs after pilot baseline measurement. |
| Scale | Support API-validated imports of up to 5,000 score rows, subject to configured request/file limits and operational capacity. |
| Availability | Preserve draft work and make failures recoverable; define uptime and recovery objectives before production launch. |
| Compatibility | Support current mainstream mobile and desktop browsers used by participating schools. |
| Observability | Capture service health, request failures, workflow outcomes, and operational metrics without logging sensitive student data. |
| Maintainability | Keep business rules in domain/API layers, use explicit workflow transitions, and validate changes with type checks, unit tests, integration tests, and authorization tests. |

## 13. Success metrics

The following are proposed initial product measures. Establish baselines in a pilot and confirm targets with school stakeholders before making them release commitments.

- **Import completion:** percentage of attempted CSV/XLSX imports that produce at least one valid draft entry.
- **Time to submit:** median time from opening the import flow to submitting a complete batch for vetting.
- **Data quality:** percentage of imported rows rejected for avoidable format or score errors; percentage of results corrected after publication.
- **Workflow throughput:** median time from teacher submission to vetting, approval, and publication.
- **Review completeness:** percentage of batches with all required decisions and audit records.
- **Adoption:** active schools and staff completing a result cycle per term.
- **Trust and usability:** support requests and user-reported confidence during results preparation and review.
- **Security:** zero confirmed cross-tenant data exposures; all authorization and tenant-isolation tests pass.

## 14. Acceptance criteria for the initial results workflow

The CSV/XLSX import and draft-review slice is ready for pilot when:

1. An authorized user can sign in and load only assignments and grading schemes available to their role.
2. Both supported file formats can be selected; invalid file type/size, malformed headers, and malformed rows produce visible errors.
3. Correctly formatted data imports into a draft using server-side score, enrollment, and duplicate validation.
4. Partial failures identify the affected row and reason without discarding valid imported rows.
5. The user can inspect all imported student identities, component scores, and totals before submission.
6. A correction requires a reason, respects component maximums, and fails safely if the entry version is stale.
7. The draft can be submitted to vetting once and the resulting state is shown; invalid transitions return clear errors.
8. Tenant isolation, assignment authorization, uploader separation-of-duties, workflow, and audit tests pass.
9. The responsive flow is usable at 360px and passes the project's accessibility and frontend quality checks.

## 15. Dependencies and risks

- School setup quality (student admission numbers, enrollments, grading schemes, teacher assignments) directly affects import success.
- Schools may use different component names, term structures, class labels, grading scales, and approval practices; configuration must be confirmed rather than assumed.
- Limited connectivity and shared devices can affect upload reliability and session security.
- Large or malformed spreadsheets can cause usability and resource issues; file limits and server-side parsing protections must remain aligned.
- The architecture includes ingestion, extraction, messaging, object storage, and notification services that are not all part of the current results-entry slice; deployments must not imply these paths are production-ready until implemented and tested.
- Student and parent access requires a verified relationship and separate authentication design.
- MFA, session recovery, retention periods, data export policy, and operational support procedures require launch decisions.

## 16. Open product decisions

Resolve these with school stakeholders before the relevant release:

1. Which staff roles and authentication/MFA journeys are mandatory for the first pilot?
2. Should School Admins be able to submit batches on behalf of teachers, and what attribution is required?
3. What file types, file-size limits, worksheet selection, and template downloads should be supported at launch?
4. What information and correction process should be available after publication?
5. Which report-card fields, school branding, class positions, and annual/cumulative calculations are required?
6. Which Nigerian regions, languages, notification channels, and data-retention requirements are in the first deployment?
7. What service-level, backup, recovery, and support targets will define production readiness?
8. What verified identity method should students and parents use when those portals are introduced?

## 17. Source of truth

This PRD complements, and does not replace, the engineering details in [ARCHITECTURE.md](./ARCHITECTURE.md) and [DEVELOPMENT.md](./DEVELOPMENT.md). If an implementation detail conflicts with this product brief, retain existing security and data-integrity invariants and resolve the product decision before changing behavior.
