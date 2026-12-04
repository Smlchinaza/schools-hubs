import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import test from "node:test";
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { AuthPrincipal } from "../src/auth/auth.types";
import { ResultsController } from "../src/results/results.controller";
import type { TenantContextService } from "../src/tenant/tenant-context.service";

const principal: AuthPrincipal = {
  sub: "20000000-0000-4000-8000-000000000002",
  schoolId: "10000000-0000-4000-8000-000000000001",
  role: "SUBJECT_TEACHER",
  email: "teacher@example.test",
};

const assignmentId = "30000000-0000-4000-8000-000000000003";
const schemeId = "40000000-0000-4000-8000-000000000004";
const studentId = "50000000-0000-4000-8000-000000000005";

function assignment(teacherUserId: string) {
  return {
    id: assignmentId,
    classArmId: "60000000-0000-4000-8000-000000000006",
    teacher: { userId: teacherUserId, deletedAt: null },
    subject: { deletedAt: null },
    classArm: { deletedAt: null },
    term: {
      id: "70000000-0000-4000-8000-000000000007",
      sessionId: "80000000-0000-4000-8000-000000000008",
      deletedAt: null,
      session: { deletedAt: null },
    },
  };
}

function gradingScheme() {
  return {
    id: schemeId,
    components: [
      {
        id: "90000000-0000-4000-8000-000000000009",
        code: "EXAM",
        maxScore: new Prisma.Decimal(100),
        weight: new Prisma.Decimal(100),
      },
    ],
  };
}

test("manual score entry creates a draft batch and an immutable version snapshot", async () => {
  const entryData: Record<string, unknown>[] = [];
  const scoreData: Record<string, unknown>[] = [];
  const versionData: Record<string, unknown>[] = [];
  let entryReadCount = 0;
  const db = {
    teacherAssignment: { findFirst: async () => assignment(principal.sub) },
    gradingScheme: { findFirst: async () => gradingScheme() },
    resultBatch: {
      findUnique: async () => null,
      create: async () => ({ id: "a0000000-0000-4000-8000-00000000000a" }),
    },
    student: {
      findMany: async () => [{ id: studentId, admissionNumber: "ST-001" }],
    },
    enrollment: { findMany: async () => [{ studentId }] },
    resultEntry: {
      findMany: async () => {
        entryReadCount += 1;
        return entryReadCount === 1 ? [] : [{ id: "b0000000-0000-4000-8000-00000000000b", studentId }];
      },
      createMany: async ({ data }: { data: Record<string, unknown>[] }) => {
        entryData.push(...data);
        return { count: data.length };
      },
    },
    resultEntryScore: {
      createMany: async ({ data }: { data: Record<string, unknown>[] }) => {
        scoreData.push(...data);
        return { count: data.length };
      },
    },
    resultEntryVersion: {
      createMany: async ({ data }: { data: Record<string, unknown>[] }) => {
        versionData.push(...data);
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
  const controller = new ResultsController(tenantContext);

  const result = await controller.enterManualScores(
    {
      teacherAssignmentId: assignmentId,
      gradingSchemeId: schemeId,
      entries: [{ admissionNumber: "ST-001", scores: { exam: 75.5 } }],
    },
    { principal },
  );

  assert.equal(result.importedCount, 1);
  assert.equal(result.rejectedCount, 0);
  assert.equal(entryData.length, 1);
  assert.equal(
    (entryData[0].totalScore as Prisma.Decimal).toString(),
    "75.5",
  );
  assert.equal(scoreData.length, 1);
  assert.equal(versionData[0].version, 1);
  assert.deepEqual(versionData[0].scores, { EXAM: 75.5 });
});

test("a subject teacher cannot enter scores for another teacher's assignment", async () => {
  let gradingSchemeWasRead = false;
  const db = {
    teacherAssignment: {
      findFirst: async () => assignment("a1000000-0000-4000-8000-00000000000a"),
    },
    gradingScheme: {
      findFirst: async () => {
        gradingSchemeWasRead = true;
        return gradingScheme();
      },
    },
  };
  const tenantContext = {
    get client() {
      return db;
    },
  } as unknown as TenantContextService;
  const controller = new ResultsController(tenantContext);

  await assert.rejects(
    controller.enterManualScores(
      {
        teacherAssignmentId: assignmentId,
        gradingSchemeId: schemeId,
        entries: [{ admissionNumber: "ST-001", scores: { EXAM: 75 } }],
      },
      { principal },
    ),
    NotFoundException,
  );
  assert.equal(gradingSchemeWasRead, false);
});

test("CSV score import maps component columns and reports successful rows", async () => {
  let entryReadCount = 0;
  const createdVersions: Record<string, unknown>[] = [];
  const db = {
    teacherAssignment: { findFirst: async () => assignment(principal.sub) },
    gradingScheme: { findFirst: async () => gradingScheme() },
    resultBatch: {
      findUnique: async () => null,
      create: async () => ({ id: "a0000000-0000-4000-8000-00000000000a" }),
    },
    student: {
      findMany: async () => [{ id: studentId, admissionNumber: "ST-001" }],
    },
    enrollment: { findMany: async () => [{ studentId }] },
    resultEntry: {
      findMany: async () => {
        entryReadCount += 1;
        return entryReadCount === 1 ? [] : [{ id: "b0000000-0000-4000-8000-00000000000b", studentId }];
      },
      createMany: async () => ({ count: 1 }),
    },
    resultEntryScore: {
      createMany: async () => ({ count: 1 }),
    },
    resultEntryVersion: {
      createMany: async ({ data }: { data: Record<string, unknown>[] }) => {
        createdVersions.push(...data);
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
  const controller = new ResultsController(tenantContext);

  const result = await controller.importCsvScores(
    {
      teacherAssignmentId: assignmentId,
      gradingSchemeId: schemeId,
      csv: "Admission_Number,exam\nST-001,75.5",
    },
    { principal },
  );

  assert.equal(result.importedCount, 1);
  assert.equal(result.rejectedCount, 0);
  assert.deepEqual(createdVersions[0].scores, { EXAM: 75.5 });
});

test("native XLSX score import maps component columns and reports successful rows", async () => {
  let entryReadCount = 0;
  const createdVersions: Record<string, unknown>[] = [];
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Scores");
  sheet.addRow(["Admission_Number", "Exam"]);
  sheet.addRow(["ST-001", 75.5]);
  const buffer = await workbook.xlsx.writeBuffer();
  const xlsxBase64 = Buffer.from(buffer).toString("base64");
  const db = {
    teacherAssignment: { findFirst: async () => assignment(principal.sub) },
    gradingScheme: { findFirst: async () => gradingScheme() },
    resultBatch: {
      findUnique: async () => null,
      create: async () => ({ id: "a0000000-0000-4000-8000-00000000000a" }),
    },
    student: {
      findMany: async () => [{ id: studentId, admissionNumber: "ST-001" }],
    },
    enrollment: { findMany: async () => [{ studentId }] },
    resultEntry: {
      findMany: async () => {
        entryReadCount += 1;
        return entryReadCount === 1
          ? []
          : [{ id: "b0000000-0000-4000-8000-00000000000b", studentId }];
      },
      createMany: async () => ({ count: 1 }),
    },
    resultEntryScore: {
      createMany: async () => ({ count: 1 }),
    },
    resultEntryVersion: {
      createMany: async ({ data }: { data: Record<string, unknown>[] }) => {
        createdVersions.push(...data);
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
  const controller = new ResultsController(tenantContext);

  const result = await controller.importXlsxScores(
    {
      teacherAssignmentId: assignmentId,
      gradingSchemeId: schemeId,
      xlsxBase64,
    },
    { principal },
  );

  assert.equal(result.importedCount, 1);
  assert.equal(result.rejectedCount, 0);
  assert.deepEqual(createdVersions[0].scores, { EXAM: 75.5 });
});

test("draft corrections reject stale versions before writing score changes", async () => {
  let scoreUpdateAttempted = false;
  const db = {
    resultBatch: {
      findFirst: async () => ({
        id: "a0000000-0000-4000-8000-00000000000a",
        status: "DRAFT",
        teacherAssignmentId: assignmentId,
        gradingSchemeId: schemeId,
      }),
    },
    teacherAssignment: { findFirst: async () => assignment(principal.sub) },
    gradingScheme: { findFirst: async () => gradingScheme() },
    resultEntry: {
      findFirst: async () => ({
        id: "b0000000-0000-4000-8000-00000000000b",
        version: 2,
        scores: [],
      }),
      updateMany: async () => {
        scoreUpdateAttempted = true;
        return { count: 1 };
      },
    },
  };
  const tenantContext = {
    get client() {
      return db;
    },
  } as unknown as TenantContextService;
  const controller = new ResultsController(tenantContext);

  await assert.rejects(
    controller.correctDraftEntry(
      "a0000000-0000-4000-8000-00000000000a",
      "b0000000-0000-4000-8000-00000000000b",
      {
        expectedVersion: 1,
        reason: "Corrected after review",
        scores: { EXAM: 82 },
      },
      { principal },
    ),
    ConflictException,
  );
  assert.equal(scoreUpdateAttempted, false);
});

test("a vetter can read only batches in their assigned scope", async () => {
  const batch = {
    id: assignmentId,
    teacherAssignment: {
      teacher: { userId: principal.sub },
      subjectId: "60000000-0000-4000-8000-000000000006",
      classArmId: "70000000-0000-4000-8000-000000000007",
      termId: "80000000-0000-4000-8000-000000000008",
    },
  };
  let scopeQuery: Record<string, unknown> | undefined;
  let assigned = true;
  const db = {
    resultBatch: { findFirst: async () => batch },
    vettingAssignment: {
      findFirst: async (args: Record<string, unknown>) => {
        scopeQuery = args;
        return assigned ? { id: "vetting-assignment" } : null;
      },
    },
  };
  const tenantContext = {
    get client() {
      return db;
    },
  } as unknown as TenantContextService;
  const controller = new ResultsController(tenantContext);
  const vetter = { principal: { ...principal, role: "EXAM_OFFICER" } };

  assert.equal(await controller.getBatch(assignmentId, vetter), batch);
  assert.deepEqual(scopeQuery?.where, {
    userId: principal.sub,
    subjectId: batch.teacherAssignment.subjectId,
    classArmId: batch.teacherAssignment.classArmId,
    termId: batch.teacherAssignment.termId,
  });

  assigned = false;
  await assert.rejects(
    controller.getBatch(assignmentId, vetter),
    ForbiddenException,
  );
});
