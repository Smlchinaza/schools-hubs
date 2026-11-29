-- DropForeignKey
ALTER TABLE "public"."academic_sessions" DROP CONSTRAINT "academic_sessions_school_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."academic_terms" DROP CONSTRAINT "academic_terms_school_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."audit_logs" DROP CONSTRAINT "audit_logs_school_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."class_arms" DROP CONSTRAINT "class_arms_school_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."enrollments" DROP CONSTRAINT "enrollments_school_id_class_arm_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."enrollments" DROP CONSTRAINT "enrollments_school_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."enrollments" DROP CONSTRAINT "enrollments_school_id_session_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."enrollments" DROP CONSTRAINT "enrollments_school_id_student_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."refresh_token_sessions" DROP CONSTRAINT "refresh_token_sessions_user_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."school_classes" DROP CONSTRAINT "school_classes_school_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."students" DROP CONSTRAINT "students_school_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."teachers" DROP CONSTRAINT "teachers_school_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."users" DROP CONSTRAINT "users_school_id_fkey";

-- AlterTable
ALTER TABLE "public"."academic_sessions" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "public"."academic_terms" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "public"."audit_logs" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "public"."class_arms" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "public"."enrollments" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "public"."refresh_token_sessions" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "public"."school_classes" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "public"."schools" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "public"."students" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "public"."teachers" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "public"."users" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AddForeignKey
ALTER TABLE "public"."users" ADD CONSTRAINT "users_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."refresh_token_sessions" ADD CONSTRAINT "refresh_token_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."audit_logs" ADD CONSTRAINT "audit_logs_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."academic_sessions" ADD CONSTRAINT "academic_sessions_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."academic_terms" ADD CONSTRAINT "academic_terms_school_id_session_id_fkey" FOREIGN KEY ("school_id", "session_id") REFERENCES "public"."academic_sessions"("school_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."school_classes" ADD CONSTRAINT "school_classes_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."class_arms" ADD CONSTRAINT "class_arms_school_id_class_id_fkey" FOREIGN KEY ("school_id", "class_id") REFERENCES "public"."school_classes"("school_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."students" ADD CONSTRAINT "students_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."teachers" ADD CONSTRAINT "teachers_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."enrollments" ADD CONSTRAINT "enrollments_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."enrollments" ADD CONSTRAINT "enrollments_school_id_student_id_fkey" FOREIGN KEY ("school_id", "student_id") REFERENCES "public"."students"("school_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."enrollments" ADD CONSTRAINT "enrollments_school_id_class_arm_id_fkey" FOREIGN KEY ("school_id", "class_arm_id") REFERENCES "public"."class_arms"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."enrollments" ADD CONSTRAINT "enrollments_school_id_session_id_fkey" FOREIGN KEY ("school_id", "session_id") REFERENCES "public"."academic_sessions"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
