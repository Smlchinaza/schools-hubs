ALTER TABLE "outbox_events"
  ADD COLUMN "available_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "locked_at" TIMESTAMPTZ(6),
  ADD COLUMN "attempt_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "last_error" TEXT,
  ADD COLUMN "failed_at" TIMESTAMPTZ(6);

ALTER TABLE "outbox_events"
  ADD CONSTRAINT "outbox_events_attempt_count_check" CHECK ("attempt_count" >= 0);

CREATE INDEX "outbox_events_dispatch_idx"
  ON "outbox_events"("school_id", "processed_at", "failed_at", "available_at", "created_at");
