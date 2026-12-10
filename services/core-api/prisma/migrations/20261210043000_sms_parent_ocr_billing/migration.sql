CREATE TYPE "SmsDeliveryStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');
CREATE TYPE "OcrExtractionStatus" AS ENUM ('PENDING_REVIEW', 'APPROVED', 'REJECTED', 'FAILED');
CREATE TYPE "BillingInvoiceStatus" AS ENUM ('PENDING', 'PAID', 'FAILED', 'CANCELLED');

CREATE TABLE "parent_links" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "school_id" UUID NOT NULL,
  "parent_user_id" UUID NOT NULL,
  "student_id" UUID NOT NULL,
  "verified_at" TIMESTAMPTZ(6) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "parent_links_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "parent_links_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE,
  CONSTRAINT "parent_links_parent_fkey" FOREIGN KEY ("school_id", "parent_user_id") REFERENCES "users"("school_id", "id") ON DELETE CASCADE,
  CONSTRAINT "parent_links_student_fkey" FOREIGN KEY ("school_id", "student_id") REFERENCES "students"("school_id", "id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "parent_links_school_id_parent_user_id_student_id_key" ON "parent_links"("school_id", "parent_user_id", "student_id");
CREATE INDEX "parent_links_school_id_parent_user_id_idx" ON "parent_links"("school_id", "parent_user_id");
CREATE INDEX "parent_links_school_id_student_id_idx" ON "parent_links"("school_id", "student_id");

CREATE TABLE "otp_challenges" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "school_id" UUID NOT NULL,
  "phone" TEXT NOT NULL,
  "code_hash" TEXT NOT NULL,
  "purpose" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "consumed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "otp_challenges_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "otp_challenges_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE
);
CREATE INDEX "otp_challenges_school_phone_purpose_created_idx" ON "otp_challenges"("school_id", "phone", "purpose", "created_at");

CREATE TABLE "sms_deliveries" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "school_id" UUID NOT NULL,
  "event_id" UUID NOT NULL,
  "phone" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "provider_message_id" TEXT,
  "status" "SmsDeliveryStatus" NOT NULL DEFAULT 'PENDING',
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "next_attempt_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_error" TEXT,
  "sent_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "sms_deliveries_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sms_deliveries_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "sms_deliveries_school_event_phone_key" ON "sms_deliveries"("school_id", "event_id", "phone");
CREATE INDEX "sms_deliveries_school_status_next_attempt_idx" ON "sms_deliveries"("school_id", "status", "next_attempt_at");

CREATE TABLE "ocr_extractions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "school_id" UUID NOT NULL,
  "batch_id" UUID NOT NULL,
  "status" "OcrExtractionStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
  "confidence" DECIMAL(5,4) NOT NULL,
  "extracted" JSONB NOT NULL,
  "review_notes" TEXT,
  "reviewed_by" UUID,
  "reviewed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "ocr_extractions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ocr_extractions_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE,
  CONSTRAINT "ocr_extractions_batch_fkey" FOREIGN KEY ("school_id", "batch_id") REFERENCES "result_batches"("school_id", "id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "ocr_extractions_school_batch_key" ON "ocr_extractions"("school_id", "batch_id");
CREATE INDEX "ocr_extractions_school_status_confidence_idx" ON "ocr_extractions"("school_id", "status", "confidence");

CREATE TABLE "billing_invoices" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "school_id" UUID NOT NULL,
  "amount_kobo" INTEGER NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'NGN',
  "status" "BillingInvoiceStatus" NOT NULL DEFAULT 'PENDING',
  "provider" TEXT NOT NULL,
  "provider_ref" TEXT,
  "idempotency_key" TEXT NOT NULL,
  "paid_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "billing_invoices_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "billing_invoices_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "billing_invoices_school_idempotency_key" ON "billing_invoices"("school_id", "idempotency_key");
CREATE INDEX "billing_invoices_school_status_created_idx" ON "billing_invoices"("school_id", "status", "created_at");

DO $$
DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'parent_links','otp_challenges','sms_deliveries','ocr_extractions','billing_invoices'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (
        "school_id" = NULLIF(current_setting(''app.current_school_id'', TRUE), '''')::uuid
      ) WITH CHECK (
        "school_id" = NULLIF(current_setting(''app.current_school_id'', TRUE), '''')::uuid
      )',
      table_name || '_tenant_isolation',
      table_name
    );
  END LOOP;
END $$;
