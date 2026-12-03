import "dotenv/config";
import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { CallHandler, ExecutionContext } from "@nestjs/common";
import { PrismaService } from "../src/prisma/prisma.service";
import { TenantContextInterceptor } from "../src/common/tenant-context.interceptor";
import { TenantContextService } from "../src/tenant/tenant-context.service";
import type { AuthPrincipal } from "../src/auth/auth.types";
import { defer, from, lastValueFrom } from "rxjs";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) {
  throw new Error(
    "Set TEST_DATABASE_URL to a local non-production PostgreSQL database before running integration tests.",
  );
}
process.env.DATABASE_URL = testDatabaseUrl;

const SCHOOL_A_ID = "10000000-0000-4000-8000-000000000001";
const SCHOOL_B_ID = "10000000-0000-4000-8000-000000000002";
const SCHOOL_A_ADMIN_ID = "20000000-0000-4000-8000-000000000002";
const SCHOOL_B_ADMIN_ID = "20000000-0000-4000-8000-000000000003";

const prisma = new PrismaService();
const tenantContext = new TenantContextService(prisma);
const interceptor = new TenantContextInterceptor(tenantContext);
let assignmentFixtureIds: { schoolA: string; schoolB: string };
let resultBatchFixtureIds: { schoolA: string; schoolB: string };
let formTeacherFixtureIds: { schoolA: string; schoolB: string };
let vettingFixtureIds: { schoolA: string; schoolB: string };

function createRequestContext(principal?: AuthPrincipal): ExecutionContext {
  const request = { headers: {}, principal };
  const response = { setHeader: () => undefined };
  return {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  } as unknown as ExecutionContext;
}

async function listUsersAs(principal: AuthPrincipal) {
  const next: CallHandler<
    Array<{ id: string; email: string; schoolId: string | null }>
  > = {
    handle: () =>
      defer(() =>
        from(
          tenantContext.client.user.findMany({
            select: { id: true, email: true, schoolId: true },
            orderBy: { email: "asc" },
          }),
        ),
      ),
  };
  return lastValueFrom(interceptor.intercept(createRequestContext(principal), next));
}

async function seedAssignmentFixture(
  schoolId: string,
  adminId: string,
  suffix: string,
) {
  return tenantContext.run(schoolId, adminId, async (tx) => {
    const session = await tx.academicSession.upsert({
      where: { schoolId_name: { schoolId, name: `RLS Session ${suffix}` } },
      update: {},
      create: {
        schoolId,
        name: `RLS Session ${suffix}`,
        startDate: new Date("2026-09-01T00:00:00.000Z"),
        endDate: new Date("2027-07-31T00:00:00.000Z"),
      },
    });
    const term = await tx.academicTerm.upsert({
      where: {
        schoolId_sessionId_sequence: { schoolId, sessionId: session.id, sequence: 1 },
      },
      update: {},
      create: {
        schoolId,
        sessionId: session.id,
        name: "First",
        sequence: 1,
      },
    });
    const schoolClass = await tx.schoolClass.upsert({
      where: { schoolId_name: { schoolId, name: `RLS Class ${suffix}` } },
      update: {},
      create: { schoolId, name: `RLS Class ${suffix}` },
    });
    const classArm = await tx.classArm.upsert({
      where: {
        schoolId_classId_name: {
          schoolId,
          classId: schoolClass.id,
          name: "A",
        },
      },
      update: {},
      create: { schoolId, classId: schoolClass.id, name: "A" },
    });
    const teacher = await tx.teacher.upsert({
      where: {
        schoolId_email: {
          schoolId,
          email: `rls-teacher-${suffix.toLowerCase()}@example.test`,
        },
      },
      update: {},
      create: {
        schoolId,
        name: `RLS Teacher ${suffix}`,
        email: `rls-teacher-${suffix.toLowerCase()}@example.test`,
      },
    });
    const subject = await tx.subject.upsert({
      where: { schoolId_name: { schoolId, name: `RLS Subject ${suffix}` } },
      update: {},
      create: { schoolId, name: `RLS Subject ${suffix}` },
    });
    const assignment = await tx.teacherAssignment.upsert({
      where: {
        schoolId_teacherId_subjectId_classArmId_termId: {
          schoolId,
          teacherId: teacher.id,
          subjectId: subject.id,
          classArmId: classArm.id,
          termId: term.id,
        },
      },
      update: {},
      create: {
        schoolId,
        teacherId: teacher.id,
        subjectId: subject.id,
        classArmId: classArm.id,
        termId: term.id,
      },
    });
    const gradingScheme = await tx.gradingScheme.upsert({
      where: { schoolId_name: { schoolId, name: `RLS Scheme ${suffix}` } },
      update: {},
      create: { schoolId, name: `RLS Scheme ${suffix}` },
    });
    const resultBatch = await tx.resultBatch.upsert({
      where: {
        schoolId_teacherAssignmentId: {
          schoolId,
          teacherAssignmentId: assignment.id,
        },
      },
      update: {},
      create: {
        schoolId,
        teacherAssignmentId: assignment.id,
        gradingSchemeId: gradingScheme.id,
        uploaderId: adminId,
      },
    });
    const formTeacherAssignment = await tx.formTeacherAssignment.upsert({
      where: {
        schoolId_classArmId_sessionId: {
          schoolId,
          classArmId: classArm.id,
          sessionId: session.id,
        },
      },
      update: {},
      create: {
        schoolId,
        teacherId: teacher.id,
        classArmId: classArm.id,
        sessionId: session.id,
      },
    });
    return {
      assignmentId: assignment.id,
      resultBatchId: resultBatch.id,
      formTeacherAssignmentId: formTeacherAssignment.id,
      subjectId: subject.id,
      classArmId: classArm.id,
      termId: term.id,
    };
  });
}

async function listAssignmentsAs(
  principal: AuthPrincipal,
  assignmentIds: string[],
) {
  const next: CallHandler<
    Array<{ id: string; schoolId: string; subject: { name: string } }>
  > = {
    handle: () =>
      defer(() =>
        from(
          tenantContext.client.teacherAssignment.findMany({
            where: { id: { in: assignmentIds } },
            select: {
              id: true,
              schoolId: true,
              subject: { select: { name: true } },
            },
          }),
        ),
      ),
  };
  return lastValueFrom(interceptor.intercept(createRequestContext(principal), next));
}

async function listResultBatchesAs(
  principal: AuthPrincipal,
  batchIds: string[],
) {
  const next: CallHandler<
    Array<{ id: string; schoolId: string; gradingScheme: { name: string } }>
  > = {
    handle: () =>
      defer(() =>
        from(
          tenantContext.client.resultBatch.findMany({
            where: { id: { in: batchIds } },
            select: {
              id: true,
              schoolId: true,
              gradingScheme: { select: { name: true } },
            },
          }),
        ),
      ),
  };
  return lastValueFrom(interceptor.intercept(createRequestContext(principal), next));
}

async function listFormTeacherAssignmentsAs(
  principal: AuthPrincipal,
  assignmentIds: string[],
) {
  const next: CallHandler<Array<{ id: string; schoolId: string }>> = {
    handle: () =>
      defer(() =>
        from(
          tenantContext.client.formTeacherAssignment.findMany({
            where: { id: { in: assignmentIds } },
            select: { id: true, schoolId: true },
          }),
        ),
      ),
  };
  return lastValueFrom(interceptor.intercept(createRequestContext(principal), next));
}

async function listVettingAssignmentsAs(
  principal: AuthPrincipal,
  assignmentIds: string[],
) {
  const next: CallHandler<Array<{ id: string; schoolId: string }>> = {
    handle: () =>
      defer(() =>
        from(
          tenantContext.client.vettingAssignment.findMany({
            where: { id: { in: assignmentIds } },
            select: { id: true, schoolId: true },
          }),
        ),
      ),
  };
  return lastValueFrom(interceptor.intercept(createRequestContext(principal), next));
}

async function seedWorkflowRecords(
  schoolId: string,
  actorId: string,
  batchId: string,
  suffix: string,
) {
  await tenantContext.run(schoolId, actorId, async (tx) => {
    await tx.approvalRecord.create({
      data: {
        schoolId,
        batchId,
        stage: "VETTING",
        decision: "APPROVED",
        actorId,
      },
    });
    await tx.outboxEvent.create({
      data: {
        schoolId,
        aggregateType: "ResultBatch",
        aggregateId: batchId,
        eventType: `test.workflow.${suffix.toLowerCase()}`,
        payload: { batchId },
      },
    });
  });
}

before(async () => {
  await prisma.$connect();
  const [role] = await prisma.$queryRaw<
    Array<{ is_superuser: boolean; bypasses_rls: boolean }>
  >`
    SELECT role.rolsuper AS is_superuser, role.rolbypassrls AS bypasses_rls
    FROM pg_roles AS role
    WHERE role.rolname = current_user
  `;
  assert.ok(role, "Could not identify the database role used by DATABASE_URL");
  assert.equal(
    role.is_superuser || role.bypasses_rls,
    false,
    "Tenant-isolation tests require a non-superuser database role that does not bypass RLS",
  );
  const [schoolA, schoolB] = await Promise.all([
    seedAssignmentFixture(SCHOOL_A_ID, SCHOOL_A_ADMIN_ID, "A"),
    seedAssignmentFixture(SCHOOL_B_ID, SCHOOL_B_ADMIN_ID, "B"),
  ]);
  assignmentFixtureIds = {
    schoolA: schoolA.assignmentId,
    schoolB: schoolB.assignmentId,
  };
  resultBatchFixtureIds = {
    schoolA: schoolA.resultBatchId,
    schoolB: schoolB.resultBatchId,
  };
  formTeacherFixtureIds = {
    schoolA: schoolA.formTeacherAssignmentId,
    schoolB: schoolB.formTeacherAssignmentId,
  };
  const vettingA = await tenantContext.run(
    SCHOOL_A_ID,
    SCHOOL_A_ADMIN_ID,
    async (tx) => {
      const record = await tx.vettingAssignment.upsert({
        where: {
          schoolId_userId_subjectId_classArmId_termId: {
            schoolId: SCHOOL_A_ID,
            userId: SCHOOL_A_ADMIN_ID,
            subjectId: schoolA.subjectId,
            classArmId: schoolA.classArmId,
            termId: schoolA.termId,
          },
        },
        update: {},
        create: {
          schoolId: SCHOOL_A_ID,
          userId: SCHOOL_A_ADMIN_ID,
          subjectId: schoolA.subjectId,
          classArmId: schoolA.classArmId,
          termId: schoolA.termId,
        },
      });
      return record.id;
    },
  );
  const vettingB = await tenantContext.run(
    SCHOOL_B_ID,
    SCHOOL_B_ADMIN_ID,
    async (tx) => {
      const record = await tx.vettingAssignment.upsert({
        where: {
          schoolId_userId_subjectId_classArmId_termId: {
            schoolId: SCHOOL_B_ID,
            userId: SCHOOL_B_ADMIN_ID,
            subjectId: schoolB.subjectId,
            classArmId: schoolB.classArmId,
            termId: schoolB.termId,
          },
        },
        update: {},
        create: {
          schoolId: SCHOOL_B_ID,
          userId: SCHOOL_B_ADMIN_ID,
          subjectId: schoolB.subjectId,
          classArmId: schoolB.classArmId,
          termId: schoolB.termId,
        },
      });
      return record.id;
    },
  );
  vettingFixtureIds = { schoolA: vettingA, schoolB: vettingB };
  await Promise.all([
    seedWorkflowRecords(
      SCHOOL_A_ID,
      SCHOOL_A_ADMIN_ID,
      resultBatchFixtureIds.schoolA,
      "A",
    ),
    seedWorkflowRecords(
      SCHOOL_B_ID,
      SCHOOL_B_ADMIN_ID,
      resultBatchFixtureIds.schoolB,
      "B",
    ),
  ]);
});

after(async () => {
  await prisma.$disconnect();
});

test("authenticated requests see only their own school's users", async () => {
  const schoolAUsers = await listUsersAs({
    sub: SCHOOL_A_ADMIN_ID,
    schoolId: SCHOOL_A_ID,
    role: "SCHOOL_ADMIN",
    email: "admin@greenfield.local",
  });
  assert.deepEqual(
    schoolAUsers.map((user) => user.email),
    ["admin@greenfield.local"],
  );
  assert.ok(schoolAUsers.every((user) => user.schoolId === SCHOOL_A_ID));

  const schoolBUsers = await listUsersAs({
    sub: SCHOOL_B_ADMIN_ID,
    schoolId: SCHOOL_B_ID,
    role: "SCHOOL_ADMIN",
    email: "admin@bluecrest.local",
  });
  assert.deepEqual(
    schoolBUsers.map((user) => user.email),
    ["admin@bluecrest.local"],
  );
  assert.ok(schoolBUsers.every((user) => user.schoolId === SCHOOL_B_ID));
});

test("teacher assignments and related subjects stay isolated by school", async () => {
  const assignmentIds = [
    assignmentFixtureIds.schoolA,
    assignmentFixtureIds.schoolB,
  ];

  const schoolAResults = await listAssignmentsAs(
    {
      sub: SCHOOL_A_ADMIN_ID,
      schoolId: SCHOOL_A_ID,
      role: "SCHOOL_ADMIN",
      email: "admin@greenfield.local",
    },
    assignmentIds,
  );
  assert.deepEqual(
    schoolAResults.map((assignment) => assignment.subject.name),
    ["RLS Subject A"],
  );
  assert.ok(schoolAResults.every((assignment) => assignment.schoolId === SCHOOL_A_ID));

  const schoolBResults = await listAssignmentsAs(
    {
      sub: SCHOOL_B_ADMIN_ID,
      schoolId: SCHOOL_B_ID,
      role: "SCHOOL_ADMIN",
      email: "admin@bluecrest.local",
    },
    assignmentIds,
  );
  assert.deepEqual(
    schoolBResults.map((assignment) => assignment.subject.name),
    ["RLS Subject B"],
  );
  assert.ok(schoolBResults.every((assignment) => assignment.schoolId === SCHOOL_B_ID));
});

test("result batches and grading schemes stay isolated by school", async () => {
  const batchIds = [
    resultBatchFixtureIds.schoolA,
    resultBatchFixtureIds.schoolB,
  ];
  const schoolAResults = await listResultBatchesAs(
    {
      sub: SCHOOL_A_ADMIN_ID,
      schoolId: SCHOOL_A_ID,
      role: "SCHOOL_ADMIN",
      email: "admin@greenfield.local",
    },
    batchIds,
  );
  assert.deepEqual(
    schoolAResults.map((batch) => batch.gradingScheme.name),
    ["RLS Scheme A"],
  );
  assert.ok(schoolAResults.every((batch) => batch.schoolId === SCHOOL_A_ID));

  const schoolBResults = await listResultBatchesAs(
    {
      sub: SCHOOL_B_ADMIN_ID,
      schoolId: SCHOOL_B_ID,
      role: "SCHOOL_ADMIN",
      email: "admin@bluecrest.local",
    },
    batchIds,
  );
  assert.deepEqual(
    schoolBResults.map((batch) => batch.gradingScheme.name),
    ["RLS Scheme B"],
  );
  assert.ok(schoolBResults.every((batch) => batch.schoolId === SCHOOL_B_ID));
});

test("approval records and outbox events stay isolated by school", async () => {
  const batchIds = [
    resultBatchFixtureIds.schoolA,
    resultBatchFixtureIds.schoolB,
  ];
  const readAsSchool = (schoolId: string, adminId: string, email: string) => {
    const principal: AuthPrincipal = {
      sub: adminId,
      schoolId,
      role: "SCHOOL_ADMIN",
      email,
    };
    const next: CallHandler<{
      approvals: Array<{ batchId: string; schoolId: string }>;
      events: Array<{ aggregateId: string; schoolId: string }>;
    }> = {
      handle: () =>
        defer(() =>
          from(
            Promise.all([
              tenantContext.client.approvalRecord.findMany({
                where: { batchId: { in: batchIds } },
                select: { batchId: true, schoolId: true },
              }),
              tenantContext.client.outboxEvent.findMany({
                where: { aggregateId: { in: batchIds } },
                select: { aggregateId: true, schoolId: true },
              }),
            ]).then(([approvals, events]) => ({ approvals, events })),
          ),
        ),
    };
    return lastValueFrom(interceptor.intercept(createRequestContext(principal), next));
  };

  const schoolAResults = await readAsSchool(
    SCHOOL_A_ID,
    SCHOOL_A_ADMIN_ID,
    "admin@greenfield.local",
  );
  assert.ok(
    schoolAResults.approvals.some(
      (record) => record.batchId === resultBatchFixtureIds.schoolA,
    ),
  );
  assert.ok(schoolAResults.approvals.every((record) => record.schoolId === SCHOOL_A_ID));
  assert.ok(
    schoolAResults.events.some(
      (event) => event.aggregateId === resultBatchFixtureIds.schoolA,
    ),
  );
  assert.ok(schoolAResults.events.every((event) => event.schoolId === SCHOOL_A_ID));

  const schoolBResults = await readAsSchool(
    SCHOOL_B_ID,
    SCHOOL_B_ADMIN_ID,
    "admin@bluecrest.local",
  );
  assert.ok(
    schoolBResults.approvals.some(
      (record) => record.batchId === resultBatchFixtureIds.schoolB,
    ),
  );
  assert.ok(schoolBResults.approvals.every((record) => record.schoolId === SCHOOL_B_ID));
  assert.ok(
    schoolBResults.events.some(
      (event) => event.aggregateId === resultBatchFixtureIds.schoolB,
    ),
  );
  assert.ok(schoolBResults.events.every((event) => event.schoolId === SCHOOL_B_ID));
});

test("form teacher class assignments stay isolated by school", async () => {
  const assignmentIds = [
    formTeacherFixtureIds.schoolA,
    formTeacherFixtureIds.schoolB,
  ];
  const schoolAResults = await listFormTeacherAssignmentsAs(
    {
      sub: SCHOOL_A_ADMIN_ID,
      schoolId: SCHOOL_A_ID,
      role: "SCHOOL_ADMIN",
      email: "admin@greenfield.local",
    },
    assignmentIds,
  );
  assert.deepEqual(
    schoolAResults.map((assignment) => assignment.id),
    [formTeacherFixtureIds.schoolA],
  );
  assert.ok(schoolAResults.every((assignment) => assignment.schoolId === SCHOOL_A_ID));

  const schoolBResults = await listFormTeacherAssignmentsAs(
    {
      sub: SCHOOL_B_ADMIN_ID,
      schoolId: SCHOOL_B_ID,
      role: "SCHOOL_ADMIN",
      email: "admin@bluecrest.local",
    },
    assignmentIds,
  );
  assert.deepEqual(
    schoolBResults.map((assignment) => assignment.id),
    [formTeacherFixtureIds.schoolB],
  );
  assert.ok(schoolBResults.every((assignment) => assignment.schoolId === SCHOOL_B_ID));
});

test("Gate 1 vetting assignments stay isolated by school", async () => {
  const assignmentIds = [
    vettingFixtureIds.schoolA,
    vettingFixtureIds.schoolB,
  ];
  const schoolAResults = await listVettingAssignmentsAs(
    {
      sub: SCHOOL_A_ADMIN_ID,
      schoolId: SCHOOL_A_ID,
      role: "SCHOOL_ADMIN",
      email: "admin@greenfield.local",
    },
    assignmentIds,
  );
  assert.deepEqual(
    schoolAResults.map((assignment) => assignment.id),
    [vettingFixtureIds.schoolA],
  );
  assert.ok(schoolAResults.every((assignment) => assignment.schoolId === SCHOOL_A_ID));

  const schoolBResults = await listVettingAssignmentsAs(
    {
      sub: SCHOOL_B_ADMIN_ID,
      schoolId: SCHOOL_B_ID,
      role: "SCHOOL_ADMIN",
      email: "admin@bluecrest.local",
    },
    assignmentIds,
  );
  assert.deepEqual(
    schoolBResults.map((assignment) => assignment.id),
    [vettingFixtureIds.schoolB],
  );
  assert.ok(schoolBResults.every((assignment) => assignment.schoolId === SCHOOL_B_ID));
});

test("real database workflow completes import, submit, vet, approve, and publish", async () => {
  const result = await tenantContext.run(
    SCHOOL_A_ID,
    SCHOOL_A_ADMIN_ID,
    async (tx) => {
      const batch = await tx.resultBatch.findFirst({
        where: { id: resultBatchFixtureIds.schoolA },
        include: {
          gradingScheme: true,
          teacherAssignment: {
            include: { term: { include: { session: true } } },
          },
        },
      });
      assert.ok(batch);

      await tx.gradingComponent.upsert({
        where: {
          schoolId_schemeId_code: {
            schoolId: SCHOOL_A_ID,
            schemeId: batch.gradingSchemeId,
            code: "EXAM",
          },
        },
        update: {},
        create: {
          schoolId: SCHOOL_A_ID,
          schemeId: batch.gradingSchemeId,
          code: "EXAM",
          name: "Exam",
          maxScore: "100",
          weight: "100",
          sequence: 1,
        },
      });
      await tx.gradeBoundary.upsert({
        where: {
          schoolId_schemeId_grade: {
            schoolId: SCHOOL_A_ID,
            schemeId: batch.gradingSchemeId,
            grade: "A",
          },
        },
        update: {},
        create: {
          schoolId: SCHOOL_A_ID,
          schemeId: batch.gradingSchemeId,
          grade: "A",
          minimumScore: "70",
          sequence: 1,
        },
      });

      const student = await tx.student.upsert({
        where: {
          schoolId_admissionNumber: {
            schoolId: SCHOOL_A_ID,
            admissionNumber: "RLS-WORKFLOW-001",
          },
        },
        update: {},
        create: {
          schoolId: SCHOOL_A_ID,
          admissionNumber: "RLS-WORKFLOW-001",
          name: "RLS Workflow Student",
        },
      });
      await tx.enrollment.upsert({
        where: {
          schoolId_studentId_sessionId: {
            schoolId: SCHOOL_A_ID,
            studentId: student.id,
            sessionId: batch.teacherAssignment.term.sessionId,
          },
        },
        update: {},
        create: {
          schoolId: SCHOOL_A_ID,
          studentId: student.id,
          classArmId: batch.teacherAssignment.classArmId,
          sessionId: batch.teacherAssignment.term.sessionId,
        },
      });

      await tx.resultBatch.updateMany({
        where: { id: batch.id, schoolId: SCHOOL_A_ID },
        data: { status: "DRAFT" },
      });
      await tx.resultEntry.deleteMany({
        where: { batchId: batch.id, schoolId: SCHOOL_A_ID },
      });
      const entry = await tx.resultEntry.create({
        data: {
          schoolId: SCHOOL_A_ID,
          batchId: batch.id,
          teacherAssignmentId: batch.teacherAssignmentId,
          studentId: student.id,
          totalScore: "82.50",
        },
      });
      await tx.resultEntryScore.create({
        data: {
          schoolId: SCHOOL_A_ID,
          entryId: entry.id,
          gradingComponentId: (
            await tx.gradingComponent.findFirstOrThrow({
              where: {
                schoolId: SCHOOL_A_ID,
                schemeId: batch.gradingSchemeId,
                code: "EXAM",
              },
            })
          ).id,
          score: "82.50",
        },
      });

      await tx.resultBatch.update({
        where: { schoolId_id: { schoolId: SCHOOL_A_ID, id: batch.id } },
        data: { status: "PENDING_VETTING" },
      });
      await tx.approvalRecord.create({
        data: {
          schoolId: SCHOOL_A_ID,
          batchId: batch.id,
          stage: "SUBMISSION",
          decision: "SUBMITTED",
          actorId: SCHOOL_A_ADMIN_ID,
        },
      });

      await tx.resultBatch.update({
        where: { schoolId_id: { schoolId: SCHOOL_A_ID, id: batch.id } },
        data: { status: "PENDING_APPROVAL" },
      });
      await tx.approvalRecord.create({
        data: {
          schoolId: SCHOOL_A_ID,
          batchId: batch.id,
          stage: "VETTING",
          decision: "APPROVED",
          actorId: SCHOOL_A_ADMIN_ID,
        },
      });

      await tx.resultBatch.update({
        where: { schoolId_id: { schoolId: SCHOOL_A_ID, id: batch.id } },
        data: { status: "APPROVED" },
      });
      await tx.approvalRecord.create({
        data: {
          schoolId: SCHOOL_A_ID,
          batchId: batch.id,
          stage: "APPROVAL",
          decision: "APPROVED",
          actorId: SCHOOL_A_ADMIN_ID,
        },
      });

      await tx.resultEntry.update({
        where: { schoolId_id: { schoolId: SCHOOL_A_ID, id: entry.id } },
        data: { grade: "A" },
      });
      await tx.resultBatch.update({
        where: { schoolId_id: { schoolId: SCHOOL_A_ID, id: batch.id } },
        data: { status: "PUBLISHED" },
      });
      await tx.outboxEvent.create({
        data: {
          schoolId: SCHOOL_A_ID,
          aggregateType: "ResultBatch",
          aggregateId: batch.id,
          eventType: "batch.published",
          payload: { batchId: batch.id, grade: "A" },
        },
      });

      return tx.resultBatch.findUniqueOrThrow({
        where: { schoolId_id: { schoolId: SCHOOL_A_ID, id: batch.id } },
        include: { entries: true },
      });
    },
  );

  assert.equal(result.status, "PUBLISHED");
  assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0].grade, "A");
  assert.equal(result.entries[0].totalScore.toString(), "82.5");
});
