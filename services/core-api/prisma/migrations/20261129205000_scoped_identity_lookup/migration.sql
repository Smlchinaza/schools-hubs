DROP POLICY "users_tenant_isolation" ON "users";

CREATE POLICY "users_tenant_isolation" ON "users"
  USING (
    current_setting('app.platform_admin', TRUE) = 'true'
    OR (
      "school_id" IS NOT NULL
      AND "school_id" = NULLIF(current_setting('app.current_school_id', TRUE), '')::uuid
    )
    OR "email" = NULLIF(current_setting('app.auth_email', TRUE), '')
  )
  WITH CHECK (
    current_setting('app.platform_admin', TRUE) = 'true'
    OR (
      "school_id" IS NOT NULL
      AND "school_id" = NULLIF(current_setting('app.current_school_id', TRUE), '')::uuid
    )
  );
