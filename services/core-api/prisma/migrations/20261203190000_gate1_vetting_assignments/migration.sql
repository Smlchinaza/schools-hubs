CREATE TABLE "vetting_assignments" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "school_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "subject_id" UUID NOT NULL,
  "class_arm_id" UUID NOT NULL,
  "term_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "vetting_assignments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "vetting_assignments_school_id_fkey"
    FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "vetting_assignments_school_id_user_id_fkey"
    FOREIGN KEY ("school_id", "user_id")
    REFERENCES "users"("school_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "vetting_assignments_school_id_subject_id_fkey"
    FOREIGN KEY ("school_id", "subject_id")
    REFERENCES "subjects"("school_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "vetting_assignments_school_id_class_arm_id_fkey"
    FOREIGN KEY ("school_id", "class_arm_id")
    REFERENCES "class_arms"("school_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "vetting_assignments_school_id_term_id_fkey"
    FOREIGN KEY ("school_id", "term_id")
    REFERENCES "academic_terms"("school_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "vetting_assignments_school_id_id_key"
  ON "vetting_assignments"("school_id", "id");
CREATE UNIQUE INDEX "vetting_assignments_scope_key"
  ON "vetting_assignments"("school_id", "user_id", "subject_id", "class_arm_id", "term_id");
CREATE INDEX "vetting_assignments_school_id_user_id_idx"
  ON "vetting_assignments"("school_id", "user_id");
CREATE INDEX "vetting_assignments_school_id_term_id_class_arm_id_subject_id_idx"
  ON "vetting_assignments"("school_id", "term_id", "class_arm_id", "subject_id");

ALTER TABLE "vetting_assignments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "vetting_assignments" FORCE ROW LEVEL SECURITY;
CREATE POLICY "vetting_assignments_tenant_isolation" ON "vetting_assignments"
  USING (
    "school_id" = NULLIF(current_setting('app.current_school_id', TRUE), '')::uuid
  )
  WITH CHECK (
    "school_id" = NULLIF(current_setting('app.current_school_id', TRUE), '')::uuid
  );
