import assert from "node:assert/strict";
import test from "node:test";
import { NotFoundException } from "@nestjs/common";
import type { AuthPrincipal } from "../src/auth/auth.types";
import { PublishedResultsService } from "../src/results/published-results.service";
import type { TenantContextService } from "../src/tenant/tenant-context.service";

const schoolId = "10000000-0000-4000-8000-000000000001";
const studentId = "50000000-0000-4000-8000-000000000005";
const termId = "60000000-0000-4000-8000-000000000006";
const classArmId = "70000000-0000-4000-8000-000000000007";

function decimal(value: number) {
  return { toNumber: () => value };
}

function createService(formTeacherAssigned = true) {
  let queriedPublishedResults = false;
  const db = {
    academicTerm: {
      findFirst: async () => ({
        id: termId,
        name: "First Term",
        sessionId: "80000000-0000-4000-8000-000000000008",
        session: {
          id: "80000000-0000-4000-8000-000000000008",
          name: "2026/2027",
        },
      }),
    },
    enrollment: {
      findFirst: async () => ({
        student: {
          id: studentId,
          name: "Ada Student",
          admissionNumber: "ST-001",
        },
        classArm: {
          id: classArmId,
          name: "A",
          schoolClass: { name: "JSS1" },
        },
      }),
    },
    formTeacherAssignment: {
      findFirst: async () => (formTeacherAssigned ? { id: "assignment" } : null),
    },
    school: {
      findUnique: async () => ({ name: "Greenfield School", state: "Lagos" }),
    },
    resultEntry: {
      findMany: async (args: { where: { batch: { is: { status: string } } } }) => {
        queriedPublishedResults = args.where.batch.is.status === "PUBLISHED";
        return [
          {
            totalScore: decimal(82),
            grade: "A",
            batch: {
              gradingScheme: {
                id: "scheme",
                gradeBoundaries: [
                  { grade: "F", minimumScore: decimal(0) },
                  { grade: "B", minimumScore: decimal(70) },
                  { grade: "A", minimumScore: decimal(75) },
                ],
              },
              teacherAssignment: {
                subject: { id: "subject", name: "Mathematics" },
              },
            },
            scores: [
              {
                score: decimal(82),
                gradingComponent: {
                  code: "EXAM",
                  name: "Exam",
                  maxScore: decimal(100),
                },
              },
            ],
          },
        ];
      },
    },
  };
  const tenantContext = {
    get client() {
      return db;
    },
  } as unknown as TenantContextService;
  return {
    service: new PublishedResultsService(tenantContext),
    get queriedPublishedResults() {
      return queriedPublishedResults;
    },
  };
}

const admin: AuthPrincipal = {
  sub: "20000000-0000-4000-8000-000000000002",
  schoolId,
  role: "SCHOOL_ADMIN",
  email: "admin@example.test",
};

test("published report returns stored grades and only published results", async () => {
  const state = createService();
  const report = await state.service.getStudentReport(studentId, termId, admin);

  assert.equal(report.subjects[0].grade, "A");
  assert.equal(report.subjects[0].totalScore, 82);
  assert.equal(report.student.admissionNumber, "ST-001");
  assert.equal(state.queriedPublishedResults, true);
});

test("form teachers can only read students in their assigned class and session", async () => {
  const state = createService(false);

  await assert.rejects(
    state.service.getStudentReport(studentId, termId, {
      ...admin,
      role: "FORM_TEACHER",
    }),
    NotFoundException,
  );
  assert.equal(state.queriedPublishedResults, false);
});

test("report card generation returns a PDF document", async () => {
  const state = createService();

  const pdf = await state.service.createReportCardPdf(studentId, termId, admin);

  assert.equal(pdf.subarray(0, 5).toString("ascii"), "%PDF-");
});
