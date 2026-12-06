CREATE TYPE "ResultVersionStatus" AS ENUM (
  'PENDING_REVIEW',
  'PENDING_APPROVAL',
  'APPROVED',
  'REJECTED',
  'STALE'
);

CREATE TABLE "result_versions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "school_id" UUID NOT NULL,
  "entry_id" UUID NOT NULL,
  "expected_version" INTEGER NOT NULL,
  "total_score" DECIMAL(5, 2) NOT NULL,
  "grade" TEXT NOT NULL,
  "score_snapshot" JSONB NOT NULL,
  "reason" TEXT NOT NULL,
  "status" "ResultVersionStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
  "requester_id" UUID NOT NULL,
  "reviewer_id" UUID,
  "approver_id" UUID,
  "review_reason" TEXT,
  "approval_reason" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "result_versions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "result_versions_expected_version_check" CHECK ("expected_version" > 0),
  CONSTRAINT "result_versions_total_score_check" CHECK ("total_score" BETWEEN 0 AND 100),
  CONSTRAINT "result_versions_school_id_fkey"
    FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "result_versions_school_id_entry_id_fkey"
    FOREIGN KEY ("school_id", "entry_id")
    REFERENCES "result_entries"("school_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "result_versions_school_id_requester_id_fkey"
    FOREIGN KEY ("school_id", "requester_id")
    REFERENCES "users"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "result_versions_school_id_reviewer_id_fkey"
    FOREIGN KEY ("school_id", "reviewer_id")
    REFERENCES "users"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "result_versions_school_id_approver_id_fkey"
    FOREIGN KEY ("school_id", "approver_id")
    REFERENCES "users"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "result_versions_school_id_id_key"
  ON "result_versions"("school_id", "id");
CREATE INDEX "result_versions_school_id_status_created_at_idx"
  ON "result_versions"("school_id", "status", "created_at");
CREATE INDEX "result_versions_school_id_entry_id_created_at_idx"
  ON "result_versions"("school_id", "entry_id", "created_at");

ALTER TABLE "result_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "result_versions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "result_versions_tenant_isolation" ON "result_versions"
  USING (
    "school_id" = NULLIF(current_setting('app.current_school_id', TRUE), '')::uuid
  )
  WITH CHECK (
    "school_id" = NULLIF(current_setting('app.current_school_id', TRUE), '')::uuid
  );
