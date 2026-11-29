CREATE TABLE "academic_sessions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "school_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "start_date" DATE NOT NULL,
  "end_date" DATE NOT NULL,
  "deleted_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "academic_sessions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "academic_sessions_date_range_check" CHECK ("start_date" <= "end_date"),
  CONSTRAINT "academic_sessions_school_id_fkey"
    FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "academic_sessions_school_id_id_key" ON "academic_sessions"("school_id", "id");
CREATE UNIQUE INDEX "academic_sessions_school_id_name_key" ON "academic_sessions"("school_id", "name");
CREATE INDEX "academic_sessions_school_id_idx" ON "academic_sessions"("school_id");

CREATE TABLE "academic_terms" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "school_id" UUID NOT NULL,
  "session_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "sequence" INTEGER NOT NULL,
  "start_date" DATE,
  "end_date" DATE,
  "deleted_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "academic_terms_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "academic_terms_sequence_check" CHECK ("sequence" BETWEEN 1 AND 3),
  CONSTRAINT "academic_terms_date_range_check"
    CHECK ("start_date" IS NULL OR "end_date" IS NULL OR "start_date" <= "end_date"),
  CONSTRAINT "academic_terms_school_id_fkey"
    FOREIGN KEY ("school_id", "session_id")
    REFERENCES "academic_sessions"("school_id", "id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "academic_terms_school_id_id_key" ON "academic_terms"("school_id", "id");
CREATE UNIQUE INDEX "academic_terms_school_id_session_id_sequence_key"
  ON "academic_terms"("school_id", "session_id", "sequence");
CREATE INDEX "academic_terms_school_id_session_id_idx" ON "academic_terms"("school_id", "session_id");

CREATE TABLE "school_classes" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "school_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "deleted_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "school_classes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "school_classes_school_id_fkey"
    FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "school_classes_school_id_id_key" ON "school_classes"("school_id", "id");
CREATE UNIQUE INDEX "school_classes_school_id_name_key" ON "school_classes"("school_id", "name");
CREATE INDEX "school_classes_school_id_idx" ON "school_classes"("school_id");

CREATE TABLE "class_arms" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "school_id" UUID NOT NULL,
  "class_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "deleted_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "class_arms_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "class_arms_school_id_fkey"
    FOREIGN KEY ("school_id", "class_id")
    REFERENCES "school_classes"("school_id", "id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "class_arms_school_id_id_key" ON "class_arms"("school_id", "id");
CREATE UNIQUE INDEX "class_arms_school_id_class_id_name_key"
  ON "class_arms"("school_id", "class_id", "name");
CREATE INDEX "class_arms_school_id_class_id_idx" ON "class_arms"("school_id", "class_id");

CREATE TABLE "students" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "school_id" UUID NOT NULL,
  "admission_number" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "deleted_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "students_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "students_school_id_fkey"
    FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "students_school_id_id_key" ON "students"("school_id", "id");
CREATE UNIQUE INDEX "students_school_id_admission_number_key"
  ON "students"("school_id", "admission_number");
CREATE INDEX "students_school_id_idx" ON "students"("school_id");

CREATE TABLE "teachers" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "school_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "phone" TEXT,
  "deleted_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "teachers_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "teachers_school_id_fkey"
    FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "teachers_school_id_id_key" ON "teachers"("school_id", "id");
CREATE UNIQUE INDEX "teachers_school_id_email_key" ON "teachers"("school_id", "email");
CREATE INDEX "teachers_school_id_idx" ON "teachers"("school_id");

CREATE TABLE "enrollments" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "school_id" UUID NOT NULL,
  "student_id" UUID NOT NULL,
  "class_arm_id" UUID NOT NULL,
  "session_id" UUID NOT NULL,
  "deleted_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "enrollments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "enrollments_school_id_fkey"
    FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE,
  CONSTRAINT "enrollments_school_id_student_id_fkey"
    FOREIGN KEY ("school_id", "student_id")
    REFERENCES "students"("school_id", "id") ON DELETE CASCADE,
  CONSTRAINT "enrollments_school_id_class_arm_id_fkey"
    FOREIGN KEY ("school_id", "class_arm_id")
    REFERENCES "class_arms"("school_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "enrollments_school_id_session_id_fkey"
    FOREIGN KEY ("school_id", "session_id")
    REFERENCES "academic_sessions"("school_id", "id") ON DELETE RESTRICT
);
CREATE UNIQUE INDEX "enrollments_school_id_student_id_session_id_key"
  ON "enrollments"("school_id", "student_id", "session_id");
CREATE INDEX "enrollments_school_id_class_arm_id_session_id_idx"
  ON "enrollments"("school_id", "class_arm_id", "session_id");

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'academic_sessions',
    'academic_terms',
    'school_classes',
    'class_arms',
    'students',
    'teachers',
    'enrollments'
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
