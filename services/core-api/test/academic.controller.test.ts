import assert from "node:assert/strict";
import test from "node:test";
import { NotFoundException } from "@nestjs/common";
import type { AuthPrincipal } from "../src/auth/auth.types";
import { AcademicController } from "../src/academic/academic.controller";
import type { TenantContextService } from "../src/tenant/tenant-context.service";

const principal: AuthPrincipal = {
  sub: "20000000-0000-4000-8000-000000000002",
  schoolId: "10000000-0000-4000-8000-000000000001",
  role: "SCHOOL_ADMIN",
  email: "admin@example.test",
};

test("subject teachers can list only their own active assignments", async () => {
  let query: Record<string, unknown> | undefined;
  const db = {
    teacherAssignment: {
      findMany: async (args: Record<string, unknown>) => {
        query = args;
        return [];
      },
    },
  };
  const tenantContext = {
    get client() {
      return db;
    },
  } as unknown as TenantContextService;
  const controller = new AcademicController(tenantContext);

  await controller.listTeacherAssignments(undefined, {
    principal: { ...principal, role: "SUBJECT_TEACHER" },
  });

  assert.deepEqual(query?.where, {
    deletedAt: null,
    teacher: {
      userId: principal.sub,
      deletedAt: null,
    },
  });
});

test("subject creation normalizes codes and records the tenant audit event", async () => {
  let createdData: Record<string, unknown> | undefined;
  let auditAction = "";
  const db = {
    subject: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        createdData = data;
        return { id: "subject-1", ...data };
      },
    },
    auditLog: {
      create: async ({ data }: { data: { action: string } }) => {
        auditAction = data.action;
        return {};
      },
    },
  };
  const tenantContext = {
    get client() {
      return db;
    },
  } as unknown as TenantContextService;
  const controller = new AcademicController(tenantContext);

  const subject = await controller.createSubject(
    { name: "Mathematics", code: "math" },
    { principal },
  );

  assert.equal(subject.code, "MATH");
  assert.deepEqual(createdData, {
    schoolId: principal.schoolId,
    name: "Mathematics",
    code: "MATH",
  });
  assert.equal(auditAction, "academic.subject.created");
});

test("teacher assignment creation verifies references and audits the term scope", async () => {
  let createdData: Record<string, unknown> | undefined;
  let auditMetadata: Record<string, unknown> | undefined;
  const db = {
    teacher: { findFirst: async () => ({ id: "teacher-1" }) },
    subject: { findFirst: async () => ({ id: "subject-1" }) },
    classArm: { findFirst: async () => ({ id: "arm-1" }) },
    academicTerm: { findFirst: async () => ({ id: "term-1" }) },
    teacherAssignment: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        createdData = data;
        return { id: "assignment-1", ...data };
      },
    },
    auditLog: {
      create: async ({ data }: { data: { metadata: Record<string, unknown> } }) => {
        auditMetadata = data.metadata;
        return {};
      },
    },
  };
  const tenantContext = {
    get client() {
      return db;
    },
  } as unknown as TenantContextService;
  const controller = new AcademicController(tenantContext);
  const ids = {
    teacherId: "20000000-0000-4000-8000-000000000010",
    subjectId: "30000000-0000-4000-8000-000000000010",
    classArmId: "40000000-0000-4000-8000-000000000010",
    termId: "50000000-0000-4000-8000-000000000010",
  };

  const assignment = await controller.createTeacherAssignment(ids, { principal });

  assert.equal(assignment.termId, ids.termId);
  assert.deepEqual(createdData, { schoolId: principal.schoolId, ...ids });
  assert.deepEqual(auditMetadata, {
    assignmentId: "assignment-1",
    ...ids,
  });
});

test("teacher assignment creation rejects an unavailable reference", async () => {
  let created = false;
  const db = {
    teacher: { findFirst: async () => ({ id: "teacher-1" }) },
    subject: { findFirst: async () => ({ id: "subject-1" }) },
    classArm: { findFirst: async () => null },
    academicTerm: { findFirst: async () => ({ id: "term-1" }) },
    teacherAssignment: {
      create: async () => {
        created = true;
        return {};
      },
    },
    auditLog: { create: async () => ({}) },
  };
  const tenantContext = {
    get client() {
      return db;
    },
  } as unknown as TenantContextService;
  const controller = new AcademicController(tenantContext);

  await assert.rejects(
    controller.createTeacherAssignment(
      {
        teacherId: "20000000-0000-4000-8000-000000000010",
        subjectId: "30000000-0000-4000-8000-000000000010",
        classArmId: "40000000-0000-4000-8000-000000000010",
        termId: "50000000-0000-4000-8000-000000000010",
      },
      { principal },
    ),
    NotFoundException,
  );
  assert.equal(created, false);
});

test("school admin setup creates a vetting assignment with an audit event", async () => {
  let createdData: Record<string, unknown> | undefined;
  let auditMetadata: Record<string, unknown> | undefined;
  const ids = {
    userId: "60000000-0000-4000-8000-000000000010",
    subjectId: "30000000-0000-4000-8000-000000000010",
    classArmId: "40000000-0000-4000-8000-000000000010",
    termId: "50000000-0000-4000-8000-000000000010",
  };
  const db = {
    user: { findFirst: async () => ({ id: ids.userId, role: "EXAM_OFFICER" }) },
    subject: { findFirst: async () => ({ id: ids.subjectId }) },
    classArm: { findFirst: async () => ({ id: ids.classArmId }) },
    academicTerm: { findFirst: async () => ({ id: ids.termId }) },
    vettingAssignment: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        createdData = data;
        return { id: "vetting-assignment-1", ...data };
      },
    },
    auditLog: {
      create: async ({ data }: { data: { metadata: Record<string, unknown> } }) => {
        auditMetadata = data.metadata;
        return {};
      },
    },
  };
  const tenantContext = {
    get client() {
      return db;
    },
  } as unknown as TenantContextService;
  const controller = new AcademicController(tenantContext);

  const assignment = await controller.createVettingAssignment(ids, { principal });

  assert.deepEqual(createdData, { schoolId: principal.schoolId, ...ids });
  assert.equal(assignment.id, "vetting-assignment-1");
  assert.deepEqual(auditMetadata, {
    assignmentId: "vetting-assignment-1",
    ...ids,
  });
});

test("vetting assignment setup rejects a user without an officer or HOD role", async () => {
  let created = false;
  const db = {
    user: { findFirst: async () => ({ id: "user-1", role: "SUBJECT_TEACHER" }) },
    subject: { findFirst: async () => ({ id: "subject-1" }) },
    classArm: { findFirst: async () => ({ id: "arm-1" }) },
    academicTerm: { findFirst: async () => ({ id: "term-1" }) },
    vettingAssignment: {
      create: async () => {
        created = true;
        return {};
      },
    },
  };
  const tenantContext = {
    get client() {
      return db;
    },
  } as unknown as TenantContextService;
  const controller = new AcademicController(tenantContext);

  await assert.rejects(
    controller.createVettingAssignment(
      {
        userId: "60000000-0000-4000-8000-000000000010",
        subjectId: "30000000-0000-4000-8000-000000000010",
        classArmId: "40000000-0000-4000-8000-000000000010",
        termId: "50000000-0000-4000-8000-000000000010",
      },
      { principal },
    ),
    NotFoundException,
  );
  assert.equal(created, false);
});

test("form teacher assignment requires a linked active form-teacher login", async () => {
  let createdData: Record<string, unknown> | undefined;
  let auditAction = "";
  const db = {
    teacher: {
      findFirst: async () => ({
        id: "teacher-1",
        user: { role: "FORM_TEACHER", isActive: true, deletedAt: null },
      }),
    },
    classArm: { findFirst: async () => ({ id: "arm-1" }) },
    academicSession: { findFirst: async () => ({ id: "session-1" }) },
    formTeacherAssignment: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        createdData = data;
        return { id: "form-assignment-1", ...data };
      },
    },
    auditLog: {
      create: async ({ data }: { data: { action: string } }) => {
        auditAction = data.action;
        return {};
      },
    },
  };
  const tenantContext = {
    get client() {
      return db;
    },
  } as unknown as TenantContextService;
  const controller = new AcademicController(tenantContext);
  const data = {
    teacherId: "20000000-0000-4000-8000-000000000010",
    classArmId: "40000000-0000-4000-8000-000000000010",
    sessionId: "50000000-0000-4000-8000-000000000010",
  };

  const assignment = await controller.createFormTeacherAssignment(data, {
    principal,
  });

  assert.deepEqual(createdData, { schoolId: principal.schoolId, ...data });
  assert.equal(assignment.sessionId, data.sessionId);
  assert.equal(auditAction, "academic.form_teacher_assignment.created");
});

test("form teacher assignment rejects users with another role", async () => {
  let created = false;
  const db = {
    teacher: {
      findFirst: async () => ({
        id: "teacher-1",
        user: { role: "SUBJECT_TEACHER", isActive: true, deletedAt: null },
      }),
    },
    classArm: { findFirst: async () => ({ id: "arm-1" }) },
    academicSession: { findFirst: async () => ({ id: "session-1" }) },
    formTeacherAssignment: {
      create: async () => {
        created = true;
        return {};
      },
    },
    auditLog: { create: async () => ({}) },
  };
  const tenantContext = {
    get client() {
      return db;
    },
  } as unknown as TenantContextService;
  const controller = new AcademicController(tenantContext);

  await assert.rejects(
    controller.createFormTeacherAssignment(
      {
        teacherId: "20000000-0000-4000-8000-000000000010",
        classArmId: "40000000-0000-4000-8000-000000000010",
        sessionId: "50000000-0000-4000-8000-000000000010",
      },
      { principal },
    ),
    NotFoundException,
  );
  assert.equal(created, false);
});
