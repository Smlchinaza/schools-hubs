CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TYPE "SchoolSubscriptionStatus" AS ENUM ('TRIAL', 'ACTIVE', 'SUSPENDED');
CREATE TYPE "UserRole" AS ENUM (
  'PLATFORM_ADMIN',
  'SCHOOL_ADMIN',
  'EXAM_OFFICER',
  'HOD',
  'FORM_TEACHER',
  'SUBJECT_TEACHER',
  'STUDENT',
  'PARENT'
);

CREATE TABLE "schools" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "name" TEXT NOT NULL,
  "state" TEXT NOT NULL,
  "subscription_status" "SchoolSubscriptionStatus" NOT NULL DEFAULT 'TRIAL',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "users" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id" UUID REFERENCES "schools"("id"),
  "email" TEXT NOT NULL UNIQUE,
  "name" TEXT NOT NULL,
  "password_hash" TEXT NOT NULL,
  "role" "UserRole" NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT TRUE,
  "deleted_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "users_school_id_idx" ON "users"("school_id");

CREATE TABLE "refresh_token_sessions" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id" UUID,
  "user_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "token_hash" TEXT NOT NULL UNIQUE,
  "device_name" TEXT,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "revoked_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "refresh_token_sessions_school_id_idx" ON "refresh_token_sessions"("school_id");
CREATE INDEX "refresh_token_sessions_user_id_idx" ON "refresh_token_sessions"("user_id");

CREATE TABLE "audit_logs" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id" UUID NOT NULL REFERENCES "schools"("id"),
  "actor_id" UUID NOT NULL,
  "action" TEXT NOT NULL,
  "metadata" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "audit_logs_school_id_idx" ON "audit_logs"("school_id");

ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "users" FORCE ROW LEVEL SECURITY;
ALTER TABLE "refresh_token_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "refresh_token_sessions" FORCE ROW LEVEL SECURITY;
ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_logs" FORCE ROW LEVEL SECURITY;

CREATE POLICY "users_tenant_isolation" ON "users"
  USING (
    current_setting('app.platform_admin', TRUE) = 'true'
    OR (
      "school_id" IS NOT NULL
      AND "school_id" = NULLIF(current_setting('app.current_school_id', TRUE), '')::uuid
    )
  )
  WITH CHECK (
    current_setting('app.platform_admin', TRUE) = 'true'
    OR (
      "school_id" IS NOT NULL
      AND "school_id" = NULLIF(current_setting('app.current_school_id', TRUE), '')::uuid
    )
  );

CREATE POLICY "refresh_sessions_tenant_isolation" ON "refresh_token_sessions"
  USING (
    current_setting('app.platform_admin', TRUE) = 'true'
    OR (
      "school_id" IS NOT NULL
      AND "school_id" = NULLIF(current_setting('app.current_school_id', TRUE), '')::uuid
    )
  )
  WITH CHECK (
    current_setting('app.platform_admin', TRUE) = 'true'
    OR (
      "school_id" IS NOT NULL
      AND "school_id" = NULLIF(current_setting('app.current_school_id', TRUE), '')::uuid
    )
  );

CREATE POLICY "audit_logs_tenant_isolation" ON "audit_logs"
  USING (
    current_setting('app.platform_admin', TRUE) = 'true'
    OR "school_id" = NULLIF(current_setting('app.current_school_id', TRUE), '')::uuid
  )
  WITH CHECK (
    current_setting('app.platform_admin', TRUE) = 'true'
    OR "school_id" = NULLIF(current_setting('app.current_school_id', TRUE), '')::uuid
  );
