import assert from "node:assert/strict";
import test from "node:test";
import {
  ConflictException,
  ForbiddenException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { AuthPrincipal } from "../src/auth/auth.types";
import { ResultCorrectionsController } from "../src/results/result-corrections.controller";
import type { TenantContextService } from "../src/tenant/tenant-context.service";

const schoolId = "10000000-0000-4000-8000-000000000001";
const requesterId = "20000000-0000-4000-8000-000000000002";
const reviewerId = "30000000-0000-4000-8000-000000000003";
const approverId = "40000000-0000-4000-8000-000000000004";
const entryId = "50000000-0000-4000-8000-000000000005";
const correctionId = "60000000-0000-4000-8000-000000000006";
const componentId = "70000000-0000-4000-8000-000000000007";

function principal(sub: string): AuthPrincipal {
  return {
    sub,
    schoolId,
    role: "SCHOOL_ADMIN",
    email: `${sub}@example.test`,
  };
}

function createController(entryVersion = 1) {
  const entry = {
    id: entryId,
    version: entryVersion,
    batch: {
      status: "PUBLISHED",
      gradingScheme: {
        components: [
          {
            id: componentId,
            code: "EXAM",
            maxScore: new Prisma.Decimal(100),
            weight: new Prisma.Decimal(100),
          },
        ],
        gradeBoundaries: [
          { grade: "F", minimumScore: new Prisma.Decimal(0) },
          { grade: "A", minimumScore: new Prisma.Decimal(75) },
        ],
      },
    },
  };
  const correction: Record<string, any> = {
    id: correctionId,
    entryId,
    expectedVersion: 1,
    totalScore: new Prisma.Decimal(88),
    grade: "A",
    scoreSnapshot: {
      EXAM: { gradingComponentId: componentId, score: 88 },
    },
    reason: "Exam score was entered incorrectly",
    status: "PENDING_REVIEW",
    requesterId,
    reviewerId: null,
    approverId: null,
    entry: {
      ...entry,
      batch: {
        ...entry.batch,
        gradingScheme: { components: entry.batch.gradingScheme.components },
      },
    },
  };
  const createdVersions: Record<string, unknown>[] = [];
  const savedAudits: Record<string, any>[] = [];
  const savedEvents: Record<string, any>[] = [];
  const scoreCreates: Record<string, unknown>[] = [];
  let scoreDeletes = 0;
  let correctionCreates = 0;
  const db = {
    resultEntry: {
      findFirst: async () => entry,
      updateMany: async ({ where }: { where: { version: number } }) =>
        where.version === entry.version
          ? ((entry.version = where.version + 1), { count: 1 })
          : { count: 0 },
    },
    resultVersion: {
      create: async ({ data }: { data: Record<string, any> }) => {
        correctionCreates += 1;
        Object.assign(correction, data);
        correction.id = correctionId;
        correction.status = "PENDING_REVIEW";
        return correction;
      },
      findFirst: async () => correction,
      updateMany: async ({
        where,
        data,
      }: {
        where: { status: string };
        data: Record<string, unknown>;
      }) => {
        if (where.status !== correction.status) return { count: 0 };
        Object.assign(correction, data);
        return { count: 1 };
      },
    },
    resultEntryScore: {
      deleteMany: async () => {
        scoreDeletes += 1;
        return { count: 1 };
      },
      createMany: async ({ data }: { data: Record<string, unknown>[] }) => {
        scoreCreates.push(...data);
        return { count: data.length };
      },
    },
    resultEntryVersion: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        createdVersions.push(data);
        return data;
      },
    },
    auditLog: {
      create: async ({ data }: { data: Record<string, any> }) => {
        savedAudits.push(data);
        return data;
      },
    },
    outboxEvent: {
      create: async ({ data }: { data: Record<string, any> }) => {
        savedEvents.push(data);
        return data;
      },
    },
  };
  const tenantContext = {
    get client() {
      return db;
    },
  } as unknown as TenantContextService;
  return {
    controller: new ResultCorrectionsController(tenantContext),
    correction,
    createdVersions,
    savedAudits,
    savedEvents,
    scoreCreates,
    get scoreDeletes() {
      return scoreDeletes;
    },
    get correctionCreates() {
      return correctionCreates;
    },
  };
}

test("published correction requires two distinct admins and records every transition", async () => {
  const state = createController();
  const request = await state.controller.requestCorrection(
    entryId,
    {
      expectedVersion: 1,
      reason: "Exam score was entered incorrectly",
      scores: { EXAM: 88 },
    },
    { principal: principal(requesterId) },
  );
  assert.deepEqual(request.scoreSnapshot, {
    EXAM: { gradingComponentId: componentId, score: 88 },
  });
  assert.equal(request.requesterId, requesterId);

  await state.controller.reviewCorrection(
    correctionId,
    { decision: "APPROVE" },
    { principal: principal(reviewerId) },
  );
  assert.equal(state.correction.status, "PENDING_APPROVAL");

  const result = await state.controller.approveCorrection(
    correctionId,
    { decision: "APPROVE" },
    { principal: principal(approverId) },
  );

  assert.equal(result.status, "APPROVED");
  assert.equal(state.correction.approverId, approverId);
  assert.deepEqual(
    state.savedEvents.map((event) => event.eventType),
    [
      "result.correction.requested",
      "result.correction.review_approved",
      "result.correction.approved",
    ],
  );
  assert.equal(state.savedAudits.length, 3);
  assert.equal(state.scoreCreates[0].score, 88);
  assert.equal(state.createdVersions[0].changedBy, approverId);
  assert.equal(state.createdVersions[0].version, 2);
});

test("a stale published result cannot create a correction request", async () => {
  const state = createController(2);

  await assert.rejects(
    state.controller.requestCorrection(
      entryId,
      {
        expectedVersion: 1,
        reason: "Exam score was entered incorrectly",
        scores: { EXAM: 88 },
      },
      { principal: principal(requesterId) },
    ),
    ConflictException,
  );
  assert.equal(state.correctionCreates, 0);
});

test("a correction requester cannot approve their own request", async () => {
  const state = createController();

  await assert.rejects(
    state.controller.reviewCorrection(
      correctionId,
      { decision: "APPROVE" },
      { principal: principal(requesterId) },
    ),
    ForbiddenException,
  );
  assert.equal(state.correction.status, "PENDING_REVIEW");
  assert.equal(state.savedAudits.length, 0);
});

test("rejection requires a reason and records the transition", async () => {
  const state = createController();

  await assert.rejects(
    state.controller.reviewCorrection(
      correctionId,
      { decision: "REJECT" },
      { principal: principal(reviewerId) },
    ),
    UnprocessableEntityException,
  );
  assert.equal(state.correction.status, "PENDING_REVIEW");

  await state.controller.reviewCorrection(
    correctionId,
    { decision: "REJECT", reason: "Evidence does not support this change" },
    { principal: principal(reviewerId) },
  );
  assert.equal(state.correction.status, "REJECTED");
  assert.equal(state.savedAudits[0].action, "results.correction.review_rejected");
  assert.equal(state.savedEvents[0].eventType, "result.correction.review_rejected");
});

test("final approval closes a stale correction without changing published scores", async () => {
  const state = createController(2);
  state.correction.status = "PENDING_APPROVAL";
  state.correction.reviewerId = reviewerId;

  const result = await state.controller.approveCorrection(
    correctionId,
    { decision: "APPROVE" },
    { principal: principal(approverId) },
  );

  assert.equal(result.status, "STALE");
  assert.equal(state.scoreDeletes, 0);
  assert.equal(state.scoreCreates.length, 0);
  assert.equal(state.correction.status, "STALE");
  assert.equal(state.savedEvents[0].eventType, "result.correction.stale");
});

test("the first-stage reviewer cannot give the final approval", async () => {
  const state = createController();
  state.correction.status = "PENDING_APPROVAL";
  state.correction.reviewerId = reviewerId;

  await assert.rejects(
    state.controller.approveCorrection(
      correctionId,
      { decision: "APPROVE" },
      { principal: principal(reviewerId) },
    ),
    ForbiddenException,
  );
  assert.equal(state.correction.status, "PENDING_APPROVAL");
  assert.equal(state.scoreDeletes, 0);
});

test("invalid proposed scores are rejected before creating a correction", async () => {
  const state = createController();

  await assert.rejects(
    state.controller.requestCorrection(
      entryId,
      {
        expectedVersion: 1,
        reason: "Exam score was entered incorrectly",
        scores: { EXAM: -1 },
      },
      { principal: principal(requesterId) },
    ),
    UnprocessableEntityException,
  );
  assert.equal(state.correctionCreates, 0);
});
