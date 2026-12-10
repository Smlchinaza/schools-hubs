ALTER TABLE "users" ADD COLUMN "phone" TEXT;
CREATE INDEX "users_school_phone_idx" ON "users"("school_id", "phone");
