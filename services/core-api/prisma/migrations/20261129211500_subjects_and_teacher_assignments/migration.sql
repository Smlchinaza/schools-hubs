CREATE TABLE "subjects" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "school_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "code" TEXT,
  "deleted_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "subjects_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "subjects_school_id_fkey"
    FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "subjects_school_id_id_key" ON "subjects"("school_id", "id");
CREATE UNIQUE INDEX "subjects_school_id_name_key" ON "subjects"("school_id", "name");
CREATE UNIQUE INDEX "subjects_school_id_code_key" ON "subjects"("school_id", "code");
CREATE INDEX "subjects_school_id_idx" ON "subjects"("school_id");

CREATE TABLE "teacher_assignments" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "school_id" UUID NOT NULL,
  "teacher_id" UUID NOT NULL,
  "subject_id" UUID NOT NULL,
  "class_arm_id" UUID NOT NULL,
  "term_id" UUID NOT NULL,
  "deleted_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "teacher_assignments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "teacher_assignments_school_id_fkey"
    FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "teacher_assignments_school_id_teacher_id_fkey"
    FOREIGN KEY ("school_id", "teacher_id")
    REFERENCES "teachers"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "teacher_assignments_school_id_subject_id_fkey"
    FOREIGN KEY ("school_id", "subject_id")
    REFERENCES "subjects"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "teacher_assignments_school_id_class_arm_id_fkey"
    FOREIGN KEY ("school_id", "class_arm_id")
    REFERENCES "class_arms"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "teacher_assignments_school_id_term_id_fkey"
    FOREIGN KEY ("school_id", "term_id")
    REFERENCES "academic_terms"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "teacher_assignments_school_id_id_key"
  ON "teacher_assignments"("school_id", "id");
CREATE UNIQUE INDEX "teacher_assignments_scope_key"
  ON "teacher_assignments"("school_id", "teacher_id", "subject_id", "class_arm_id", "term_id");
CREATE INDEX "teacher_assignments_school_id_term_id_class_arm_id_idx"
  ON "teacher_assignments"("school_id", "term_id", "class_arm_id");
CREATE INDEX "teacher_assignments_school_id_teacher_id_idx"
  ON "teacher_assignments"("school_id", "teacher_id");

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['subjects', 'teacher_assignments']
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
