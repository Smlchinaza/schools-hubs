CREATE TABLE "form_teacher_assignments" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "school_id" UUID NOT NULL,
  "teacher_id" UUID NOT NULL,
  "class_arm_id" UUID NOT NULL,
  "session_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "form_teacher_assignments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "form_teacher_assignments_school_id_fkey"
    FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "form_teacher_assignments_school_id_teacher_id_fkey"
    FOREIGN KEY ("school_id", "teacher_id")
    REFERENCES "teachers"("school_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "form_teacher_assignments_school_id_class_arm_id_fkey"
    FOREIGN KEY ("school_id", "class_arm_id")
    REFERENCES "class_arms"("school_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "form_teacher_assignments_school_id_session_id_fkey"
    FOREIGN KEY ("school_id", "session_id")
    REFERENCES "academic_sessions"("school_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "form_teacher_assignments_school_id_class_arm_id_session_id_key"
  ON "form_teacher_assignments"("school_id", "class_arm_id", "session_id");
CREATE INDEX "form_teacher_assignments_school_id_teacher_id_session_id_idx"
  ON "form_teacher_assignments"("school_id", "teacher_id", "session_id");

ALTER TABLE "result_entries" ADD COLUMN "grade" TEXT;

ALTER TABLE "form_teacher_assignments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "form_teacher_assignments" FORCE ROW LEVEL SECURITY;
CREATE POLICY "form_teacher_assignments_tenant_isolation"
  ON "form_teacher_assignments"
  USING (
    "school_id" = NULLIF(current_setting('app.current_school_id', TRUE), '')::uuid
  )
  WITH CHECK (
    "school_id" = NULLIF(current_setting('app.current_school_id', TRUE), '')::uuid
  );
