import assert from "node:assert/strict";
import test from "node:test";
import type { AuthPrincipal } from "../src/auth/auth.types";
import { ImportsController } from "../src/people/imports.controller";
import type { TenantContextService } from "../src/tenant/tenant-context.service";

const principal: AuthPrincipal = {
  sub: "20000000-0000-4000-8000-000000000002",
  schoolId: "10000000-0000-4000-8000-000000000001",
  role: "SCHOOL_ADMIN",
  email: "admin@example.test",
};

test("student imports enroll valid rows and report invalid references per row", async () => {
  const createdStudents: unknown[] = [];
  const createdEnrollments: unknown[] = [];
  let studentReadCount = 0;
  const db = {
    academicSession: {
      findMany: async () => [{ id: "session-1", name: "2025/2026" }],
    },
    schoolClass: {
      findMany: async () => [
        {
          name: "JSS1",
          arms: [{ id: "arm-1", name: "Gold" }],
        },
      ],
    },
    student: {
      findMany: async () => {
        studentReadCount += 1;
        return studentReadCount === 1
          ? []
          : [{ id: "student-1", admissionNumber: "A-1" }];
      },
      createMany: async ({ data }: { data: unknown[] }) => {
        createdStudents.push(...data);
        return { count: data.length };
      },
    },
    enrollment: {
      createMany: async ({ data }: { data: unknown[] }) => {
        createdEnrollments.push(...data);
        return { count: data.length };
      },
    },
    auditLog: { create: async () => ({}) },
  };
  const tenantContext = {
    get client() {
      return db;
    },
  } as unknown as TenantContextService;
  const controller = new ImportsController(tenantContext);

  const result = await controller.importStudents(
    {
      csv: [
        "admission_number,name,session,class,arm",
        "A-1,Ada Lovelace,2025/2026,jss1,gold",
        "A-2,Grace Hopper,missing-session,JSS1,Gold",
      ].join("\n"),
    },
    { principal },
  );

  assert.equal(result.importedCount, 1);
  assert.equal(result.rejectedCount, 1);
  assert.equal(result.errors[0].code, "SESSION_NOT_FOUND");
  assert.equal(createdStudents.length, 1);
  assert.deepEqual(createdEnrollments, [
    {
      schoolId: principal.schoolId,
      studentId: "student-1",
      classArmId: "arm-1",
      sessionId: "session-1",
    },
  ]);
});

test("teacher imports normalize emails and retain the optional phone column", async () => {
  let createdRows: Array<{ name: string; email: string; phone?: string }> = [];
  const db = {
    teacher: {
      findMany: async () => [],
      createMany: async ({
        data,
      }: {
        data: Array<{ name: string; email: string; phone?: string }>;
      }) => {
        createdRows = data;
        return { count: data.length };
      },
    },
    auditLog: { create: async () => ({}) },
  };
  const tenantContext = {
    get client() {
      return db;
    },
  } as unknown as TenantContextService;
  const controller = new ImportsController(tenantContext);

  const result = await controller.importTeachers(
    {
      csv: [
        "name,email,phone",
        "Ada Lovelace,ADA@example.test,+2348000000000",
        "Ada Duplicate,ada@example.test,",
      ].join("\n"),
    },
    { principal },
  );

  assert.equal(result.importedCount, 1);
  assert.equal(result.rejectedCount, 1);
  assert.equal(result.errors[0].code, "DUPLICATE_TEACHER_EMAIL");
  assert.deepEqual(createdRows, [
    {
      schoolId: principal.schoolId,
      name: "Ada Lovelace",
      email: "ada@example.test",
      phone: "+2348000000000",
    },
  ]);
});
