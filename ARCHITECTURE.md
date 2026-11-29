# ARCHITECTURE.md — Nigerian Secondary School Results Platform

Diagrams are in Mermaid. They render natively in GitHub, GitLab, VS Code (Markdown Preview Mermaid Support extension), Cursor, Notion and https://mermaid.live.

---

## 1. System Architecture

```mermaid
flowchart TB
    subgraph Clients["Clients (PWA, mobile-first)"]
        A1["School Admin"]
        A2["Exam Officer / HOD"]
        A3["Teacher"]
        A4["Student"]
        A5["Parent"]
        A6["Platform Super Admin"]
    end

    WEB["Next.js PWA"]
    GW["API Gateway<br/>JWT check, rate limit, routing"]

    Clients --> WEB --> GW

    subgraph Core["core-api (NestJS modular monolith)"]
        IAM["Identity & Access"]
        TEN["Tenant / School"]
        ACA["Academic Structure"]
        PPL["People"]
        WF["Workflow / Approval"]
        RES["Results"]
        RPT["Report Card"]
        NOT["Notification"]
        AUD["Audit"]
        BIL["Billing"]
    end

    ING["Ingestion Service<br/>upload, validate, quarantine"]
    EXT["Extraction Service<br/>Python FastAPI, OCR"]

    GW --> IAM
    GW --> TEN
    GW --> ACA
    GW --> PPL
    GW --> WF
    GW --> RES
    GW --> RPT
    GW --> BIL
    GW --> ING

    MQ{{"RabbitMQ<br/>event bus and job queues"}}

    WF <--> MQ
    ING <--> MQ
    EXT <--> MQ
    RES <--> MQ
    NOT <--> MQ
    RPT <--> MQ
    AUD <--> MQ
    BIL <--> MQ

    subgraph Data["Data layer"]
        PG[("PostgreSQL<br/>Row-Level Security")]
        RD[("Redis<br/>cache, sessions, rate limits")]
        S3[("Object Storage<br/>quarantine, clean, reports")]
    end

    Core --> PG
    Core --> RD
    ING --> S3
    ING --> PG
    EXT --> S3
    EXT --> PG
    RPT --> S3
    IAM --> RD

    subgraph External["External services"]
        SMS["Termii SMS"]
        PAY["Paystack / Flutterwave"]
        OCRC["Azure Document Intelligence<br/>or Google Document AI"]
        AV["ClamAV malware scan"]
        MAIL["Email provider"]
    end

    NOT --> SMS
    NOT --> MAIL
    BIL --> PAY
    EXT --> OCRC
    ING --> AV

    subgraph Obs["Observability"]
        PROM["Prometheus and Grafana"]
        SEN["Sentry"]
        LOG["Structured logs"]
    end

    Core -.-> Obs
    ING -.-> Obs
    EXT -.-> Obs
```

---

## 2. Result Workflow (Two Approval Gates)

```mermaid
flowchart TD
    START(["Teacher records scores on printed template or enters digitally"]) --> UP["Teacher uploads sheet"]
    UP --> V1{"Ingestion checks<br/>type, size, malware,<br/>duplicate hash, QR match"}
    V1 -- Fail --> Q["QUARANTINED<br/>teacher notified"]
    Q --> UP
    V1 -- Pass --> PV["PENDING_VETTING"]

    PV --> G1{"GATE 1<br/>Exam Officer / HOD vets<br/>right class, subject, readable?"}
    G1 -- Reject with reason --> VR["VETTING_REJECTED"]
    VR --> UP
    G1 -- Approve --> VT["VETTED"]

    VT --> EX["EXTRACTING<br/>align template, read cells,<br/>score confidence"]
    EX -- Failure --> EF["EXTRACTION_FAILED"]
    EF --> MAN["Teacher uses manual entry<br/>or re-uploads"]
    MAN --> TC
    EX -- Success --> EXD["EXTRACTED"]

    EXD --> TC["Teacher reviews flagged<br/>low-confidence cells and confirms"]
    TC --> TCF["TEACHER_CONFIRMED"]
    TCF --> PA["PENDING_APPROVAL"]

    PA --> G2{"GATE 2<br/>School Admin approves<br/>scan beside extracted data"}
    G2 -- Reject with reason --> RJ["REJECTED"]
    RJ --> TC
    G2 -- Approve --> AP["APPROVED"]

    AP --> MAP["Results service maps scores<br/>to students, computes total,<br/>grade, position, averages"]
    MAP --> PUB["PUBLISHED"]
    PUB --> N["Notify students and parents<br/>SMS, email, in-app"]
    PUB --> AL[("Audit log entry")]
    N --> END(["Students and parents view results"])
```

---

## 3. Batch State Machine

```mermaid
stateDiagram-v2
    [*] --> UPLOADED
    UPLOADED --> QUARANTINED: validation or malware fail
    QUARANTINED --> UPLOADED: teacher re-uploads
    UPLOADED --> SCANNED_SAFE: checks pass
    SCANNED_SAFE --> PENDING_VETTING
    PENDING_VETTING --> VETTED: Gate 1 approve
    PENDING_VETTING --> VETTING_REJECTED: Gate 1 reject
    VETTING_REJECTED --> UPLOADED: teacher re-uploads
    VETTED --> EXTRACTING
    EXTRACTING --> EXTRACTED: success
    EXTRACTING --> EXTRACTION_FAILED: failure
    EXTRACTION_FAILED --> EXTRACTED: manual entry
    EXTRACTED --> TEACHER_CONFIRMED: flagged cells confirmed
    TEACHER_CONFIRMED --> PENDING_APPROVAL
    PENDING_APPROVAL --> APPROVED: Gate 2 approve
    PENDING_APPROVAL --> REJECTED: Gate 2 reject
    REJECTED --> EXTRACTED: teacher corrects
    APPROVED --> PUBLISHED
    PUBLISHED --> [*]
```

---

## 4. Upload, Vetting and Extraction Sequence

```mermaid
sequenceDiagram
    autonumber
    actor T as Teacher
    participant W as Web PWA
    participant G as API Gateway
    participant I as Ingestion Service
    participant S as Object Storage
    participant MQ as RabbitMQ
    participant WF as Workflow Service
    actor V as Exam Officer
    participant E as Extraction Service
    actor A as School Admin
    participant R as Results Service
    participant N as Notification
    participant AU as Audit

    T->>W: Select score sheet photo
    W->>W: Compress image, chunk for resumable upload
    W->>G: POST /batches and file chunks (JWT)
    G->>I: Forward (role and assignment verified)
    I->>S: Store in quarantine bucket
    I->>I: Malware scan, MIME check, hash, decode QR
    alt checks fail
        I->>MQ: batch.quarantined
        MQ->>N: Notify teacher
    else checks pass
        I->>S: Move to clean bucket
        I->>MQ: batch.scanned_safe
        MQ->>WF: Create vetting task
        WF->>AU: Log transition
    end

    V->>W: Open vetting queue
    W->>G: GET /vetting/queue
    V->>G: POST /batches/:id/vet (approve or reject)
    G->>WF: Decision recorded
    alt rejected
        WF->>MQ: batch.vetting_rejected
        MQ->>N: Notify teacher with reason
    else approved
        WF->>MQ: batch.vetted
        MQ->>E: Start extraction job
        E->>S: Fetch file
        E->>E: Align template, read cells, score confidence
        E->>MQ: extraction.completed
        MQ->>WF: Update to EXTRACTED
    end

    T->>G: Review flagged cells, PATCH entries
    T->>G: POST /batches/:id/confirm
    G->>WF: TEACHER_CONFIRMED, then PENDING_APPROVAL

    A->>G: GET /approvals/queue
    A->>G: POST /batches/:id/approve
    G->>WF: Approve (uploader cannot approve own batch)
    WF->>MQ: batch.approved
    MQ->>R: Map scores to students
    R->>R: Compute total, grade, position, averages
    R->>MQ: results.published
    MQ->>N: SMS or in-app to students and parents
    MQ->>AU: Append audit entries
```

---

## 5. Authorization and Tenant Isolation Flow

```mermaid
flowchart LR
    REQ["Incoming request"] --> GW["API Gateway<br/>verify JWT, rate limit"]
    GW --> RBAC{"Role allowed<br/>for this route?"}
    RBAC -- No --> D1["403 Forbidden"]
    RBAC -- Yes --> ABAC{"Attribute check<br/>assigned subject,<br/>class and term?<br/>owns record?"}
    ABAC -- No --> D2["403 Forbidden"]
    ABAC -- Yes --> TX["Open DB transaction<br/>SET app.current_school_id<br/>SET app.current_user_id"]
    TX --> RLS{"PostgreSQL RLS<br/>school_id matches?"}
    RLS -- No --> D3["Zero rows returned"]
    RLS -- Yes --> EXEC["Execute query"]
    EXEC --> AUDIT["Write audit log<br/>for sensitive actions"]
    AUDIT --> RESP["Response"]
```

---

## 6. Core Entity Relationships

```mermaid
erDiagram
    SCHOOL ||--o{ ACADEMIC_SESSION : has
    ACADEMIC_SESSION ||--|{ TERM : contains
    SCHOOL ||--o{ CLASS : has
    CLASS ||--|{ CLASS_ARM : divides
    SCHOOL ||--o{ SUBJECT : offers
    SCHOOL ||--|| GRADING_SCHEME : configures
    GRADING_SCHEME ||--|{ GRADE_BOUNDARY : defines
    SCHOOL ||--o{ USER : employs
    USER ||--o{ TEACHER_ASSIGNMENT : receives
    SUBJECT ||--o{ TEACHER_ASSIGNMENT : in
    CLASS_ARM ||--o{ TEACHER_ASSIGNMENT : in
    SCHOOL ||--o{ STUDENT : enrols
    STUDENT ||--o{ ENROLLMENT : has
    CLASS_ARM ||--o{ ENROLLMENT : contains
    STUDENT ||--o{ PARENT_LINK : linked
    USER ||--o{ PARENT_LINK : parent
    TERM ||--o{ RESULT_BATCH : receives
    USER ||--o{ RESULT_BATCH : uploads
    RESULT_BATCH ||--|{ RESULT_ENTRY : contains
    RESULT_BATCH ||--o{ APPROVAL_RECORD : tracked_by
    STUDENT ||--o{ RESULT_ENTRY : scored_in
    STUDENT ||--o{ RESULT : earns
    RESULT ||--|{ RESULT_VERSION : versioned_as
    SCHOOL ||--o{ AUDIT_LOG : records

    SCHOOL {
        uuid id PK
        string name
        string state
        string subscription_status
    }
    RESULT_BATCH {
        uuid id PK
        uuid school_id FK
        uuid term_id FK
        uuid subject_id FK
        uuid class_arm_id FK
        uuid uploader_id FK
        string status
        string file_hash
    }
    RESULT_ENTRY {
        uuid id PK
        uuid batch_id FK
        uuid student_id FK
        decimal ca1
        decimal ca2
        decimal exam
        decimal confidence
        boolean flagged
        string raw_extracted_value
        string confirmed_value
    }
    RESULT {
        uuid id PK
        uuid student_id FK
        uuid subject_id FK
        uuid term_id FK
        decimal total
        string grade
        int position
    }
    RESULT_VERSION {
        uuid id PK
        uuid result_id FK
        int version
        string reason
        uuid approved_by FK
    }
    AUDIT_LOG {
        uuid id PK
        uuid school_id FK
        uuid actor_id FK
        string action
        json metadata
        timestamp created_at
    }
```

---

## 7. Deployment View

```mermaid
flowchart TB
    U["Users on mobile and desktop"] --> CDN["CDN and WAF"]
    CDN --> LB["Load Balancer"]

    subgraph Cluster["Container platform (Docker, Kubernetes later)"]
        WEBP["web pods"]
        COREP["core-api pods"]
        INGP["ingestion pods"]
        EXTP["extraction pods<br/>autoscale on queue depth"]
        WRK["background workers"]
    end

    LB --> WEBP
    LB --> COREP
    LB --> INGP

    subgraph Managed["Managed services (in-region preferred)"]
        PGM[("PostgreSQL primary and replica")]
        RDM[("Redis")]
        MQM{{"RabbitMQ"}}
        OBJ[("S3-compatible storage<br/>encrypted at rest")]
    end

    COREP --> PGM
    COREP --> RDM
    COREP --> MQM
    INGP --> OBJ
    INGP --> MQM
    EXTP --> OBJ
    EXTP --> MQM
    WRK --> MQM
    WRK --> PGM

    PGM --> BK[("Daily encrypted backups<br/>tested restores")]
    Cluster -.-> MON["Prometheus, Grafana, Sentry"]
```
