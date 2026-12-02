CREATE TYPE "ResultBatchStatus" AS ENUM ('DRAFT');

ALTER TABLE "users"
  ADD CONSTRAINT "users_school_id_id_key" UNIQUE ("school_id", "id");

ALTER TABLE "teachers"
  ADD COLUMN "user_id" UUID,
  ADD CONSTRAINT "teachers_school_id_user_id_key" UNIQUE ("school_id", "user_id"),
  ADD CONSTRAINT "teachers_school_id_user_id_fkey"
    FOREIGN KEY ("school_id", "user_id")
    REFERENCES "users"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "grading_schemes" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "school_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "deleted_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "grading_schemes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "grading_schemes_school_id_fkey"
    FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "grading_schemes_school_id_id_key"
  ON "grading_schemes"("school_id", "id");
CREATE UNIQUE INDEX "grading_schemes_school_id_name_key"
  ON "grading_schemes"("school_id", "name");
CREATE INDEX "grading_schemes_school_id_idx" ON "grading_schemes"("school_id");

CREATE TABLE "grading_components" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "school_id" UUID NOT NULL,
  "scheme_id" UUID NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "max_score" DECIMAL(7, 2) NOT NULL,
  "weight" DECIMAL(5, 2) NOT NULL,
  "sequence" INTEGER NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "grading_components_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "grading_components_max_score_check" CHECK ("max_score" > 0),
  CONSTRAINT "grading_components_weight_check" CHECK ("weight" > 0 AND "weight" <= 100),
  CONSTRAINT "grading_components_sequence_check" CHECK ("sequence" > 0),
  CONSTRAINT "grading_components_school_id_scheme_id_fkey"
    FOREIGN KEY ("school_id", "scheme_id")
    REFERENCES "grading_schemes"("school_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "grading_components_school_id_id_key"
  ON "grading_components"("school_id", "id");
CREATE UNIQUE INDEX "grading_components_school_id_scheme_id_code_key"
  ON "grading_components"("school_id", "scheme_id", "code");
CREATE UNIQUE INDEX "grading_components_school_id_scheme_id_sequence_key"
  ON "grading_components"("school_id", "scheme_id", "sequence");
CREATE INDEX "grading_components_school_id_scheme_id_idx"
  ON "grading_components"("school_id", "scheme_id");

CREATE TABLE "grade_boundaries" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "school_id" UUID NOT NULL,
  "scheme_id" UUID NOT NULL,
  "grade" TEXT NOT NULL,
  "minimum_score" DECIMAL(5, 2) NOT NULL,
  "sequence" INTEGER NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "grade_boundaries_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "grade_boundaries_minimum_score_check"
    CHECK ("minimum_score" BETWEEN 0 AND 100),
  CONSTRAINT "grade_boundaries_sequence_check" CHECK ("sequence" > 0),
  CONSTRAINT "grade_boundaries_school_id_scheme_id_fkey"
    FOREIGN KEY ("school_id", "scheme_id")
    REFERENCES "grading_schemes"("school_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "grade_boundaries_school_id_id_key"
  ON "grade_boundaries"("school_id", "id");
CREATE UNIQUE INDEX "grade_boundaries_school_id_scheme_id_grade_key"
  ON "grade_boundaries"("school_id", "scheme_id", "grade");
CREATE UNIQUE INDEX "grade_boundaries_school_id_scheme_id_minimum_score_key"
  ON "grade_boundaries"("school_id", "scheme_id", "minimum_score");
CREATE UNIQUE INDEX "grade_boundaries_school_id_scheme_id_sequence_key"
  ON "grade_boundaries"("school_id", "scheme_id", "sequence");
CREATE INDEX "grade_boundaries_school_id_scheme_id_idx"
  ON "grade_boundaries"("school_id", "scheme_id");

CREATE TABLE "result_batches" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "school_id" UUID NOT NULL,
  "teacher_assignment_id" UUID NOT NULL,
  "grading_scheme_id" UUID NOT NULL,
  "uploader_id" UUID NOT NULL,
  "status" "ResultBatchStatus" NOT NULL DEFAULT 'DRAFT',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "result_batches_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "result_batches_school_id_fkey"
    FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "result_batches_school_id_teacher_assignment_id_fkey"
    FOREIGN KEY ("school_id", "teacher_assignment_id")
    REFERENCES "teacher_assignments"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "result_batches_school_id_grading_scheme_id_fkey"
    FOREIGN KEY ("school_id", "grading_scheme_id")
    REFERENCES "grading_schemes"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "result_batches_school_id_uploader_id_fkey"
    FOREIGN KEY ("school_id", "uploader_id")
    REFERENCES "users"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "result_batches_school_id_id_key"
  ON "result_batches"("school_id", "id");
CREATE UNIQUE INDEX "result_batches_school_id_teacher_assignment_id_key"
  ON "result_batches"("school_id", "teacher_assignment_id");
CREATE UNIQUE INDEX "result_batches_school_id_id_teacher_assignment_id_key"
  ON "result_batches"("school_id", "id", "teacher_assignment_id");
CREATE INDEX "result_batches_school_id_uploader_id_idx"
  ON "result_batches"("school_id", "uploader_id");

CREATE TABLE "result_entries" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "school_id" UUID NOT NULL,
  "batch_id" UUID NOT NULL,
  "teacher_assignment_id" UUID NOT NULL,
  "student_id" UUID NOT NULL,
  "total_score" DECIMAL(5, 2) NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "result_entries_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "result_entries_total_score_check" CHECK ("total_score" BETWEEN 0 AND 100),
  CONSTRAINT "result_entries_version_check" CHECK ("version" > 0),
  CONSTRAINT "result_entries_school_id_fkey"
    FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "result_entries_school_id_batch_id_teacher_assignment_id_fkey"
    FOREIGN KEY ("school_id", "batch_id", "teacher_assignment_id")
    REFERENCES "result_batches"("school_id", "id", "teacher_assignment_id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "result_entries_school_id_student_id_fkey"
    FOREIGN KEY ("school_id", "student_id")
    REFERENCES "students"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "result_entries_school_id_id_key"
  ON "result_entries"("school_id", "id");
CREATE UNIQUE INDEX "result_entries_school_id_teacher_assignment_id_student_id_key"
  ON "result_entries"("school_id", "teacher_assignment_id", "student_id");
CREATE INDEX "result_entries_school_id_batch_id_idx"
  ON "result_entries"("school_id", "batch_id");

CREATE TABLE "result_entry_scores" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "school_id" UUID NOT NULL,
  "entry_id" UUID NOT NULL,
  "grading_component_id" UUID NOT NULL,
  "score" DECIMAL(7, 2) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "result_entry_scores_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "result_entry_scores_score_check" CHECK ("score" >= 0),
  CONSTRAINT "result_entry_scores_school_id_fkey"
    FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "result_entry_scores_school_id_entry_id_fkey"
    FOREIGN KEY ("school_id", "entry_id")
    REFERENCES "result_entries"("school_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "result_entry_scores_school_id_grading_component_id_fkey"
    FOREIGN KEY ("school_id", "grading_component_id")
    REFERENCES "grading_components"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "result_entry_scores_school_id_id_key"
  ON "result_entry_scores"("school_id", "id");
CREATE UNIQUE INDEX "result_entry_scores_school_id_entry_id_grading_component_id_key"
  ON "result_entry_scores"("school_id", "entry_id", "grading_component_id");
CREATE INDEX "result_entry_scores_school_id_entry_id_idx"
  ON "result_entry_scores"("school_id", "entry_id");

CREATE TABLE "result_entry_versions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "school_id" UUID NOT NULL,
  "entry_id" UUID NOT NULL,
  "version" INTEGER NOT NULL,
  "total_score" DECIMAL(5, 2) NOT NULL,
  "scores" JSONB NOT NULL,
  "reason" TEXT,
  "changed_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "result_entry_versions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "result_entry_versions_version_check" CHECK ("version" > 0),
  CONSTRAINT "result_entry_versions_total_score_check" CHECK ("total_score" BETWEEN 0 AND 100),
  CONSTRAINT "result_entry_versions_school_id_fkey"
    FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "result_entry_versions_school_id_entry_id_fkey"
    FOREIGN KEY ("school_id", "entry_id")
    REFERENCES "result_entries"("school_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "result_entry_versions_school_id_changed_by_fkey"
    FOREIGN KEY ("school_id", "changed_by")
    REFERENCES "users"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "result_entry_versions_school_id_id_key"
  ON "result_entry_versions"("school_id", "id");
CREATE UNIQUE INDEX "result_entry_versions_school_id_entry_id_version_key"
  ON "result_entry_versions"("school_id", "entry_id", "version");
CREATE INDEX "result_entry_versions_school_id_entry_id_idx"
  ON "result_entry_versions"("school_id", "entry_id");

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'grading_schemes',
    'grading_components',
    'grade_boundaries',
    'result_batches',
    'result_entries',
    'result_entry_scores',
    'result_entry_versions'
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
