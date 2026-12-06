# DEVELOPMENT.md — Nigerian Secondary School Results Platform

> **Purpose of this file:** This is the single source of truth for engineers and AI coding assistants working on this repository. Read it fully before generating or modifying code. If a request conflicts with this document, say so and ask before proceeding.

---

## 1. Project Overview

A multi-tenant SaaS platform where Nigerian secondary schools register, manage staff and students, and publish academic results.

**Core flow:** Teachers record scores on a printed template (or enter/upload them digitally) → the upload is **vetted** → the system **extracts** the scores → the teacher **confirms** → the **school admin approves** → scores are mapped to student profiles with computed grades → results are published to students and parents.

**Primary users:** Platform Super Admin, School Admin/Principal, Exam Officer/VP/HOD, Form Teacher, Subject Teacher, Student, Parent.

**Guiding principles**

1. **Result integrity is the product.** No silent overwrites, ever. Every change is versioned and audited.
2. **Tenant isolation is non-negotiable.** One school must never see another school's data.
3. **Never trust OCR blindly.** Every extracted value carries a confidence score; low-confidence values require human confirmation.
4. **Build for Nigerian realities:** low bandwidth, mid-range Android phones, intermittent power, students without email, SMS-first communication.
5. **Start simple.** Modular monolith + two independent services. Split further only when there is evidence of need.

---

## 2. Tech Stack

| Layer | Choice |
|---|---|
| Monorepo | pnpm workspaces + Turborepo |
| Frontend | Next.js (App Router) + TypeScript + Tailwind + shadcn/ui, built as a PWA |
| Core backend | NestJS (TypeScript) |
| OCR service | Python 3.12 + FastAPI + OpenCV (+ Azure Document Intelligence / Google Document AI) |
| Database | PostgreSQL 16 with Row-Level Security (RLS) |
| ORM / migrations | Prisma (core) or TypeORM; SQL migrations for RLS policies |
| Cache / sessions | Redis |
| Messaging | RabbitMQ (events + job queues); BullMQ for in-service jobs |
| File storage | S3-compatible object storage (signed URLs, encryption at rest) |
| Auth | JWT (short-lived) + rotating refresh tokens, argon2 password hashing |
| Validation | Zod (frontend/shared), class-validator (NestJS DTOs) |
| Testing | Jest + Supertest (backend), Vitest + Testing Library (frontend), Playwright (E2E), pytest (OCR) |
| Observability | OpenTelemetry, Prometheus, Grafana, Sentry, structured JSON logs (pino) |
| CI/CD | GitHub Actions, Docker; Kubernetes later |
| Integrations | Paystack/Flutterwave (payments), Termii (SMS), WhatsApp Business API (optional) |

---

## 3. Repository Structure

```
.
├── apps/
│   └── web/                      # Next.js PWA (all roles)
├── services/
│   ├── core-api/                 # NestJS modular monolith (see §4)
│   │   └── src/modules/
│   │       ├── identity/         # auth, roles, permissions, MFA
│   │       ├── tenant/           # school profiles, subscription state
│   │       ├── academic/         # sessions, terms, classes, subjects, grading schemes
│   │       ├── people/           # students, teachers, parents, bulk import
│   │       ├── workflow/         # batch state machine, vetting & approval queues
│   │       ├── results/          # scores, grades, positions, versions
│   │       ├── reportcard/       # PDF generation, remarks, transcripts
│   │       ├── notification/     # SMS, email, in-app
│   │       ├── audit/            # append-only audit log
│   │       └── billing/          # subscriptions
│   ├── ingestion-service/        # NestJS: upload, validation, quarantine, malware scan
│   └── extraction-service/       # FastAPI: template alignment, OCR, confidence
├── packages/
│   ├── contracts/                # shared DTOs, Zod schemas, event payload types
│   ├── config/                   # eslint, tsconfig, prettier presets
│   ├── ui/                       # shared React components
│   └── utils/                    # grading helpers, date/term helpers
├── infra/
│   ├── docker/                   # Dockerfiles, docker-compose.dev.yml
│   ├── k8s/                      # manifests/Helm (later)
│   └── db/                       # migrations, RLS policies, seed scripts
├── docs/
│   ├── ARCHITECTURE.md           # Mermaid diagrams
│   ├── adr/                      # Architecture Decision Records
│   └── score-sheet-template/     # printable template spec + QR payload format
├── .github/workflows/
├── DEVELOPMENT.md
└── README.md
```

---

## 4. Service Boundaries

Deploy as **three runtime units** initially:

1. **core-api** — modular monolith. Each folder in `modules/` is a future microservice. Modules **must not** import each other's internals; they communicate through exported service interfaces or domain events only.
2. **ingestion-service** — independent because uploads are bursty and security-sensitive.
3. **extraction-service** — independent because OCR is CPU-heavy and Python-based.

**Rules for modular boundaries**

- A module owns its tables. No other module queries them directly; use the module's public service or an event.
- Cross-module calls go through an interface exported from `module/index.ts` only.
- No shared database tables between modules except `schools` (tenant key) and `audit_logs` (write-only from others).
- When a module is later extracted, replacing an in-process call with REST/gRPC should require changes only in the adapter layer.

**Sync vs async**

- Synchronous (REST/gRPC): reads, user-facing commands needing an immediate answer.
- Asynchronous (RabbitMQ events): state transitions, notifications, OCR jobs, report generation.

---

## 5. Result Workflow (State Machine)

This is the heart of the system. Implement it in `workflow/` as an explicit state machine; **no code outside this module may change a batch's status.**

```
UPLOADED → SCANNED_SAFE → PENDING_VETTING → VETTED | VETTING_REJECTED
VETTED → EXTRACTING → EXTRACTED → TEACHER_CONFIRMED → PENDING_APPROVAL
PENDING_APPROVAL → APPROVED | REJECTED
APPROVED → PUBLISHED
```

Failure/side states: `QUARANTINED` (failed validation or malware scan), `EXTRACTION_FAILED`.

**Gates**

- **Gate 1 — Vetting** (Exam Officer/HOD): checks right class, right subject, readable, correct term/session. Rejection requires a reason.
- **Gate 2 — Approval** (School Admin): sees the original scan beside extracted data. Rejection requires a reason.

**Invariants**

- Every transition: validates the actor's role + scope, writes an `ApprovalRecord`, writes an `AuditLog` entry, emits a domain event — in one transaction (use the outbox pattern).
- A user **cannot approve a batch they uploaded** (separation of duties).
- Transitions are idempotent; replaying an event must not duplicate results.
- Published results are **immutable**. Corrections create a new `ResultVersion` with `reason`, `requested_by`, `approved_by`.

**Events** (defined in `packages/contracts`): `batch.uploaded`, `batch.submitted_for_vetting`, `batch.scanned_safe`, `batch.vetted`, `batch.vetting_rejected`, `extraction.completed`, `batch.teacher_confirmed`, `batch.approved`, `batch.rejected`, `results.published`, `result.corrected`.

---

## 6. Multi-Tenancy & Authorization

### Tenant isolation

- Every tenant-owned table has a non-null `school_id`.
- Enable **PostgreSQL RLS** on every such table. Policy: `school_id = current_setting('app.current_school_id')::uuid`.
- On each request, a NestJS interceptor sets `app.current_school_id` (and `app.current_user_id`) from the verified JWT inside the DB transaction/connection.
- The application DB role **must not** be a superuser and **must not** bypass RLS.
- Platform Super Admin operations use a separate, audited code path and **do not** see student scores by default.
- Object storage keys are prefixed `schools/{school_id}/...`; signed URLs are short-lived (≤ 5 min).

### RBAC + attribute checks

| Role | Scope |
|---|---|
| `PLATFORM_ADMIN` | Onboard schools, billing, support (no student scores) |
| `SCHOOL_ADMIN` | Whole school; Gate 2 approvals |
| `EXAM_OFFICER` / `HOD` | Gate 1 vetting within assigned departments/classes |
| `FORM_TEACHER` | Own class: remarks, attendance, view results |
| `SUBJECT_TEACHER` | Upload/enter results **only** for assigned (subject, class, term) |
| `STUDENT` | Own results only |
| `PARENT` | Linked children only |

- Use a `@Roles()` decorator for coarse checks and a **policy/ability layer** (e.g., CASL) for attribute checks (teacher + subject + class + term).
- **Deny by default.** Every controller route must declare its permission; a CI test fails on undeclared routes.
- Never trust IDs from the client for ownership; re-check against the DB.

### Authentication

- Staff: email + password; **MFA required** for School Admin and Exam Officer.
- Students: admission number + PIN. Parents: phone number + OTP (SMS).
- Access token 15 min; refresh token rotation with reuse detection; device/session list per user.
- Rate limit login and OTP endpoints per IP and per account; lock out after repeated failures.

---

## 7. Data Model (Core Entities)

```
School ─┬─ AcademicSession ── Term
        ├─ Class ── ClassArm
        ├─ Subject
        ├─ GradingScheme ── GradeBoundary
        ├─ User (role) ── TeacherAssignment (teacher, subject, class_arm)
        ├─ Student ── Enrollment (student, class_arm, session)
        ├─ ParentLink (parent, student)
        ├─ ResultBatch (status, file refs, uploader, term, subject, class_arm)
        │     └─ ResultEntry (student, ca1, ca2, exam, confidence, flagged)
        ├─ ApprovalRecord (batch, stage, actor, decision, reason)
        ├─ Result (student, subject, term, total, grade, position) ── ResultVersion
        └─ AuditLog (append-only)
```

**Conventions**

- Primary keys: UUID v7. Timestamps: `created_at`, `updated_at` (UTC, `timestamptz`).
- Soft delete (`deleted_at`) for people and academic structure; **never** delete results or audit logs.
- Money in kobo (integer). Phone numbers stored E.164 (`+234...`).
- Unique constraints must include `school_id` (e.g., `UNIQUE(school_id, admission_number)`).

---

## 8. Nigerian Domain Rules

- **Grading is configurable per school.** Default seed: WAEC-style — A1 75–100, B2 70–74, B3 65–69, C4 60–64, C5 55–59, C6 50–54, D7 45–49, E8 40–44, F9 0–39. Also support A–F schemes.
- **Score weights are per school** (e.g., CA1 + CA2 + Exam as 40/60 or 30/70). Never hard-code them; read from the school's `GradingScheme`.
- **Three terms per session**; support cumulative/annual averages, class position, subject average, class average. Handle **ties in position** correctly (equal totals share a rank).
- Class naming: JSS1–JSS3, SS1–SS3, with arms (A, B, Gold, etc.).
- Admission numbers are school-specific free-text; do not assume a format.
- Support **session format** `2025/2026`.
- Validate scores against max marks (e.g., CA ≤ 20, Exam ≤ 60) based on the scheme; reject out-of-range values.
- Currency: NGN (₦). Timezone: `Africa/Lagos`. Default locale: `en-NG`.

---

## 9. Upload & Extraction Pipeline

**Ingestion service** (before anything reaches the vetter):

1. Auth + permission check: is this teacher assigned to this subject/class/term?
2. Accept only PDF/JPG/PNG/XLSX/CSV; enforce size limits; verify MIME by magic bytes, not extension.
3. Store in **quarantine bucket**; run malware scan (ClamAV).
4. Compute SHA-256; reject duplicates for the same batch context.
5. Decode the **QR code**; verify it matches the claimed school/class/subject/term/session.
6. On success → move to clean bucket → emit `batch.scanned_safe`.

**Extraction service**

- Input: the vetted file + template spec.
- Steps: deskew/perspective-correct → align to template via QR/corner markers → crop each cell → recognise digits → output `{student_id, field, value, confidence}`.
- **Confidence threshold** is configurable (default 0.90). Cells below threshold are `flagged = true` and **must** be confirmed by the teacher.
- Provide fallback paths: Excel/CSV import and in-app manual entry share the same `ResultEntry` model and the same workflow gates.
- Never auto-correct values silently. Keep both `raw_extracted_value` and `confirmed_value`.

**Client-side**: compress images before upload (target ≤ 1.5 MB), use resumable uploads (tus or chunked), show progress, and retry gracefully on flaky networks.

---

## 10. Coding Standards

**General**

- TypeScript `strict: true`. No `any` without a justified comment. Python code typed and checked with mypy.
- Small, single-purpose functions. Prefer pure functions for grading and ranking logic (these are heavily unit-tested).
- No business logic in controllers; controllers parse → call service → map response.
- Use DTOs for all input/output; never return ORM entities directly.
- Use dependency injection; avoid global singletons.
- Errors: throw domain-specific exceptions; map to a consistent error envelope (see §11).
- Never log PII (names, phone numbers, scores) at `info` or above. Log IDs, not values.
- Config via environment variables, validated at startup (fail fast). Never commit secrets.

**Naming**

- Files: `kebab-case`. Classes: `PascalCase`. Variables/functions: `camelCase`. DB tables/columns: `snake_case`, plural tables.
- Events: `domain.past_tense` (e.g., `batch.approved`).

**Frontend**

- Mobile-first; test at 360px width. Target Lighthouse PWA ≥ 90.
- Keep bundles small; lazy-load heavy views; avoid large dependencies.
- Accessible by default (labels, focus states, contrast). Support slow 3G: skeleton states, optimistic UI where safe.
- Server state with TanStack Query; forms with React Hook Form + Zod.

---

## 11. API Conventions

- REST, versioned: `/api/v1/...`. JSON only. Pagination via cursor or `page`/`limit` (max 100).
- Idempotency-Key header on all POSTs that create batches, payments or publish results.
- Standard error envelope:

```json
{
  "error": {
    "code": "BATCH_INVALID_STATE",
    "message": "Batch cannot be approved from state EXTRACTING.",
    "details": {},
    "request_id": "..."
  }
}
```

- Every response carries `X-Request-Id`; propagate it through logs and events (correlation ID).
- OpenAPI/Swagger generated for every service; `packages/contracts` is the shared type source.
- Webhooks (Paystack/Flutterwave): verify signatures, process idempotently.

**Key endpoints (illustrative)**

```
POST   /api/v1/batches                      # create upload session
POST   /api/v1/batches/:id/files            # resumable upload
GET    /api/v1/vetting/queue                # Gate 1 queue
POST   /api/v1/batches/:id/vet              # approve/reject (reason required on reject)
GET    /api/v1/batches/:id/extraction       # extracted cells + confidence
PATCH  /api/v1/batches/:id/entries/:entryId # teacher corrects flagged cell
POST   /api/v1/batches/:id/confirm          # teacher confirms
GET    /api/v1/approvals/queue              # Gate 2 queue
POST   /api/v1/batches/:id/approve          # School Admin decision
GET    /api/v1/students/:id/results         # scoped by role
POST   /api/v1/results/entries/:entryId/corrections  # request published-result correction
GET    /api/v1/results/corrections/queue            # School Admin correction queue
POST   /api/v1/results/corrections/:id/review       # first-stage decision
POST   /api/v1/results/corrections/:id/approve      # final-stage decision
```

---

## 12. Security Checklist (applies to every PR)

- [ ] Route has explicit role/permission declaration
- [ ] Ownership/scope re-validated server-side (school, class, subject)
- [ ] RLS policy exists for any new tenant table
- [ ] Input validated and size-limited; file type verified by content
- [ ] No PII in logs; no secrets in code
- [ ] Audit log written for sensitive actions (approve, reject, publish, correct, role change, export)
- [ ] Rate limiting applied to auth, OTP and upload endpoints
- [ ] Dependencies scanned (npm audit / pip-audit / Trivy in CI)
- [ ] OWASP Top 10 considered (IDOR, injection, broken access control especially)

**Data protection (NDPA 2023)**: students are minors. Collect only necessary data, record parental/guardian consent, support data export and deletion requests, define retention periods, and keep a breach-response runbook in `docs/`.

---

## 13. Testing Requirements

| Area | Minimum |
|---|---|
| Grading/ranking utils | 100% branch coverage, include tie and boundary cases (e.g., 74.5, 75, 0, 100) |
| Workflow state machine | Test every valid and invalid transition, role and scope |
| Authorization | Cross-tenant access attempts must fail (dedicated test suite) |
| RLS | Integration tests proving School A cannot read School B |
| API | Contract tests per endpoint (happy path + 401/403/404/422) |
| Extraction | Golden-set of sample sheets (clean, smudged, skewed, low-light) with accuracy thresholds |
| E2E (Playwright) | Upload → vet → extract → confirm → approve → student sees result |

CI must pass lint, type-check, unit, integration tests and security scans before merge.

---

## 14. Git & Delivery

- Trunk-based with short-lived branches: `feat/…`, `fix/…`, `chore/…`.
- Conventional Commits (`feat(workflow): add vetting rejection reason`).
- PRs must be small, reference an issue, include tests, and update docs/ADR if architecture changes.
- Database migrations are forward-only, reviewed, and tested against a copy of staging data. Never edit an applied migration.
- Environments: `local` (docker-compose) → `staging` → `production`. Feature flags for risky features (e.g., OCR rollout per school).
- Backups daily with **tested** restores; document RPO/RTO.

---

## 15. Local Development

The core API and seed script load `services/core-api/.env`. For a local database, copy `.env.example` to `.env` in that directory and set `DATABASE_URL`, `TEST_DATABASE_URL`, `JWT_ACCESS_SECRET`, and `JWT_REFRESH_SECRET`. Both database URLs should point to the local development database; never use a production URL for integration tests. Start PostgreSQL before applying migrations or seeding:

```powershell
docker compose -f infra/docker/docker-compose.dev.yml up -d postgres
docker compose -f infra/docker/docker-compose.dev.yml exec -T postgres psql -U schools_hubs -d schools_hubs -f /docker-entrypoint-initdb.d/10-app-role.sql
cd services/core-api
pnpm db:migrate
pnpm db:seed
pnpm dev
```

`DATABASE_URL` must use `schools_hubs_app`, a non-superuser role. The SQL setup runs automatically for a new database volume; the `exec` command also applies it to an existing local volume and transfers existing schema objects to the app role. Run `pnpm test:integration` after migrations and seeding to verify the API tenant context and PostgreSQL RLS together. The integration test deliberately requires `TEST_DATABASE_URL` so it cannot accidentally run against the database configured for the app.

The web app proxies `/api/*` requests to `CORE_API_URL` so browser requests stay same-origin. Local development defaults to `http://localhost:3001`; production builds require `CORE_API_URL` to be set to the deployed core API origin (for example, in the Vercel web project's Environment Variables) before building and deploying. Its Results workspace supports CSV and XLSX imports with `admission_number` plus the grading scheme component codes as headers, followed by editable draft review and submission for vetting.

```bash
pnpm install
docker compose -f infra/docker/docker-compose.dev.yml up -d   # requires Docker Desktop
pnpm dev                                  # runs web + core-api + ingestion-service
cd services/extraction-service
python -m venv .venv
.\.venv\Scripts\python -m pip install -e .
.\.venv\Scripts\python -m uvicorn app.main:app --reload
```

The core identity foundation now includes Prisma migrations, RLS policies, rotating refresh sessions, and seed data for two schools. Add future tenant-owned tables in forward-only migrations and preserve the two-school seed requirement so tenant-isolation can always be tested locally.

### Academic structure and people imports

The core API provides school-admin-only endpoints for academic sessions, their three ordered terms, classes, and class arms:

- `GET/POST /api/v1/academic/sessions`
- `POST /api/v1/academic/sessions/:sessionId/terms`
- `GET/POST /api/v1/academic/classes`
- `POST /api/v1/academic/classes/:classId/arms`
- `GET/POST /api/v1/academic/subjects`
- `GET/POST /api/v1/academic/teacher-assignments`
- `GET /api/v1/people/teachers`
- `POST /api/v1/imports/students`
- `POST /api/v1/imports/teachers`

Create a session, its terms, classes, and arms before importing students. Import endpoints accept JSON with a `csv` string (maximum 1 MB, 5,000 data rows). Student CSV headers are `admission_number,name,session,class,arm`; each row creates a student and an enrollment for the named session/class/arm. Teacher CSV headers are `name,email`; an optional `phone` column is supported. Teacher imports create school-scoped directory profiles, not login accounts.

The importer reports valid rows imported and per-row errors (CSV line numbers include the header). Valid rows are retained when other rows fail validation. Duplicate admission numbers and teacher emails are rejected; names for sessions/classes/arms and session/class/arm references are matched case-insensitively. All new academic and people tables use RLS and tenant-consistent foreign keys. Apply this feature's forward migration with `pnpm db:migrate` from `services/core-api`.

Subjects are school-scoped and may have an optional code. Assignments are scoped to one teacher, subject, class arm, and term; create the teacher profile through CSV import first. Assignment references are revalidated in the authenticated tenant context, and duplicate assignments are rejected. `GET /api/v1/academic/teacher-assignments` optionally accepts `termId` to filter results; School Admins see school assignments and Subject Teachers see only their own active assignments. Both roles can list school grading schemes.

Teacher profiles can be linked to existing active `SUBJECT_TEACHER` or `FORM_TEACHER` logins using `GET /api/v1/people/subject-teacher-accounts` or `GET /api/v1/people/form-teacher-accounts`, and `POST /api/v1/people/teachers/:teacherId/link-account` or `POST /api/v1/people/teachers/:teacherId/link-form-teacher-account`, respectively. School admins configure grading schemes through `POST /api/v1/academic/grading-schemes`; component weights must total 100, and grade boundaries must be unique, ascending, and start at zero.

The result-entry slice supports manual JSON entry (`POST /api/v1/results/entries`) and CSV import (`POST /api/v1/results/import`). CSV headers are `admission_number` followed by each scheme component code (case-insensitive). Each score is checked against its component maximum; totals are the weighted component percentages normalized to 100. Only active students enrolled in the assignment's class arm for that session are accepted. Valid rows are saved in a draft batch while invalid rows are returned with row/line errors; each assignment can have one draft batch and each student can appear once in that assignment. `GET /api/v1/results/batches/:batchId` reads a batch, and `PATCH /api/v1/results/batches/:batchId/entries/:entryId` corrects a draft entry with an expected version and reason; every accepted revision stores a score snapshot. Subject teachers can access only their linked assignments.

The workflow API moves manual/CSV result batches through `DRAFT → PENDING_VETTING → PENDING_APPROVAL → APPROVED → PUBLISHED`. A teacher or school admin submits a draft using `POST /api/v1/workflow/batches/:batchId/submit`; Exam Officers/HODs review `GET /api/v1/workflow/vetting/queue` and decide with `POST /api/v1/workflow/batches/:batchId/vet`; School Admins review `GET /api/v1/workflow/approvals/queue`, decide with `POST /api/v1/workflow/batches/:batchId/approve`, and list approved batches awaiting publication with `GET /api/v1/workflow/publishing/queue`. They publish approved batches with `POST /api/v1/workflow/batches/:batchId/publish`. Batch details are available to the uploader's authorized school roles and to a Gate 1 officer only within their assigned subject/class/term scope. Rejection requires a reason and returns the batch to `DRAFT` for correction and resubmission. A batch uploader cannot vet or approve their own batch. Every transition conditionally updates the batch and writes its approval record, audit entry, and transactional outbox event together. Published batches cannot be edited through the draft-correction endpoint.

Outbox events are dispatched from PostgreSQL to the durable RabbitMQ queue `schools-hubs.domain-events`. Configure `OUTBOX_RABBITMQ_URL` to enable the dispatcher; without it, events remain persisted and the API logs that dispatch is disabled. Delivery is at least once: publisher confirms are required before an event is marked processed, transient failures use exponential backoff, and events that exceed eight attempts are marked failed for operator review. Messages carry the outbox UUID as their RabbitMQ `messageId`; downstream consumers must use it for idempotency because a process crash after broker confirmation can result in redelivery.

Native XLSX imports use `POST /api/v1/results/import/xlsx` with `teacherAssignmentId`, `gradingSchemeId`, and a base64 XLSX payload (`xlsxBase64`; `base64` and `xlsx` are accepted aliases). The first worksheet is used, with `admission_number` and each scheme component code in the header row. XLSX validation, scoring, enrollment checks, duplicate handling, and draft-batch behavior match CSV imports.

Gate 1 is scope-bound before production use. School admins create class/subject/term vetting assignments with `POST /api/v1/academic/vetting-assignments` and review them with `GET /api/v1/academic/vetting-assignments`. Each assignment requires an active `EXAM_OFFICER` or `HOD` user plus one subject, class arm, and term. Vetting queues and decisions are restricted to those exact scopes; a Gate 1 officer with no matching assignment cannot vet a batch. Student/parent self-service remains future work.

Published results are available to School Admins throughout their tenant and to Form Teachers only for assigned class arms and sessions. School Admins assign Form Teachers with `POST /api/v1/academic/form-teacher-assignments` and can review assignments with `GET /api/v1/academic/form-teacher-assignments`; each assignment requires a linked, active `FORM_TEACHER` login and is audited. `GET /api/v1/results/students/:studentId/published?termId=:termId` returns published subject totals, applied grades, and component breakdowns. `GET /api/v1/results/students/:studentId/report-card?termId=:termId` returns the same published data as a PDF. Grades are resolved against each batch's school-configured grade boundaries and stored when the batch is published.

School Admins can request a published-result correction from `POST /api/v1/results/entries/:entryId/corrections`, supplying `expectedVersion`, a reason, and scores keyed by grading-component code. `GET /api/v1/results/assignments/:teacherAssignmentId/published-entries` supports the admin correction workspace, and `GET /api/v1/results/corrections/queue` lists requests awaiting action. The requester cannot approve their own request; one admin must approve the review stage and a different admin must make the final decision through `POST /api/v1/results/corrections/:correctionId/review` and `/approve`. Final approval conditionally updates the published entry, score rows, grade, and immutable history in the same tenant transaction. A request whose expected entry version has become stale is closed without applying the snapshot. Requests, decisions, stale closures, audit records, and outbox events are persisted together.

---

## 16. Phased Scope (do not build ahead without approval)

**Phase 1 — MVP**
School onboarding, roles/auth, student & teacher bulk import (CSV), academic structure, manual and Excel result entry, Gate 1 + Gate 2, grading engine, report card PDF, audit log.

**Phase 2**
Template-based scanning + OCR with confidence review, SMS notifications, parent portal, billing (Paystack/Flutterwave).

**Phase 3**
Analytics, transcripts, WAEC/NECO registration exports, offline-first improvements, custom digit-recognition model.

---

## 17. Instructions for AI Coding Assistants

1. **Read §1, §5, §6 and §8 before writing any feature code.**
2. Always include `school_id` handling and permission checks. If a task omits them, add them anyway and mention it.
3. Do not change batch status outside `workflow/`.
4. Never overwrite published results; create a new version.
5. Never hard-code grading boundaries, score weights or max marks.
6. Prefer extending existing modules and `packages/contracts` types over creating new patterns.
7. Write tests with the code. Include at least one negative/authorization test per endpoint.
8. Keep changes minimal and scoped; do not refactor unrelated files.
9. When uncertain about a domain rule, **ask** rather than guess; Nigerian school practices vary.
10. After completing a task, summarise: files changed, migrations added, events emitted, tests added, and any assumptions made.

---

## 18. Glossary

| Term | Meaning |
|---|---|
| CA | Continuous Assessment (class tests, assignments) |
| Arm | A division of a class level (e.g., SS2 Gold) |
| Vetting | Gate 1 review of an upload before extraction |
| Approval | Gate 2 admin sign-off before scores are mapped to students |
| Batch | One uploaded score sheet for a subject + class + term |
| WAEC / NECO | National examination bodies (West African / National Examinations Council) |
| NDPA | Nigeria Data Protection Act 2023 |
