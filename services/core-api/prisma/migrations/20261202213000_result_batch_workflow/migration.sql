ALTER TYPE "ResultBatchStatus" ADD VALUE 'PENDING_VETTING' AFTER 'DRAFT';
ALTER TYPE "ResultBatchStatus" ADD VALUE 'PENDING_APPROVAL' AFTER 'PENDING_VETTING';
ALTER TYPE "ResultBatchStatus" ADD VALUE 'APPROVED' AFTER 'PENDING_APPROVAL';
ALTER TYPE "ResultBatchStatus" ADD VALUE 'PUBLISHED' AFTER 'APPROVED';

CREATE TABLE "approval_records" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "school_id" UUID NOT NULL,
  "batch_id" UUID NOT NULL,
  "stage" TEXT NOT NULL,
  "decision" TEXT NOT NULL,
  "reason" TEXT,
  "actor_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "approval_records_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "approval_records_school_id_fkey"
    FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "approval_records_school_id_batch_id_fkey"
    FOREIGN KEY ("school_id", "batch_id")
    REFERENCES "result_batches"("school_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "approval_records_school_id_actor_id_fkey"
    FOREIGN KEY ("school_id", "actor_id")
    REFERENCES "users"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "approval_records_school_id_batch_id_created_at_idx"
  ON "approval_records"("school_id", "batch_id", "created_at");

CREATE TABLE "outbox_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "school_id" UUID NOT NULL,
  "aggregate_type" TEXT NOT NULL,
  "aggregate_id" UUID NOT NULL,
  "event_type" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processed_at" TIMESTAMPTZ(6),
  CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "outbox_events_school_id_fkey"
    FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "outbox_events_school_id_processed_at_created_at_idx"
  ON "outbox_events"("school_id", "processed_at", "created_at");

ALTER TABLE "approval_records" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "approval_records" FORCE ROW LEVEL SECURITY;
CREATE POLICY "approval_records_tenant_isolation" ON "approval_records"
  USING (
    "school_id" = NULLIF(current_setting('app.current_school_id', TRUE), '')::uuid
  )
  WITH CHECK (
    "school_id" = NULLIF(current_setting('app.current_school_id', TRUE), '')::uuid
  );

ALTER TABLE "outbox_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "outbox_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY "outbox_events_tenant_isolation" ON "outbox_events"
  USING (
    "school_id" = NULLIF(current_setting('app.current_school_id', TRUE), '')::uuid
  )
  WITH CHECK (
    "school_id" = NULLIF(current_setting('app.current_school_id', TRUE), '')::uuid
  );
