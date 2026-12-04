import assert from "node:assert/strict";
import test from "node:test";
import {
  ConflictException,
  ForbiddenException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { WorkflowController } from "../src/workflow/workflow.controller";
import type { TenantContextService } from "../src/tenant/tenant-context.service";

const schoolId = "10000000-0000-4000-8000-000000000001";
const uploaderId = "20000000-0000-4000-8000-000000000002";
const batchId = "30000000-0000-4000-8000-000000000003";
const principal = {
  sub: "40000000-0000-4000-8000-000000000004",
  schoolId,
  role: "EXAM_OFFICER",
  email: "officer@example.test",
};

function createController(
  status: string,
  entryCount = 1,
  updateCount = 1,
  gradeBoundaries = [{ grade: "A", minimumScore: { toNumber: () => 75 } }],
) {
  const savedApprovals: Record<string, unknown>[] = [];
  const savedAudits: Record<string, unknown>[] = [];
  const savedEvents: Record<string, unknown>[] = [];
  const updates: Record<string, unknown>[] = [];
  const gradeUpdates: Record<string, unknown>[] = [];
  const db = {
    resultBatch: {
      findFirst: async () => ({
        id: batchId,
        status,
        uploaderId,
        gradingScheme: {
          id: "scheme",
          gradeBoundaries,
        },
        entries:
          entryCount === 0
            ? []
            : [{ id: "entry-1", totalScore: { toNumber: () => 82 }, grade: null }],
      }),
      updateMany: async (args: Record<string, unknown>) => {
        updates.push(args);
        return { count: updateCount };
      },
    },
    resultEntry: {
      updateMany: async (args: Record<string, unknown>) => {
        gradeUpdates.push(args);
        return { count: 1 };
      },
    },
    approvalRecord: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        savedApprovals.push(data);
        return data;
      },
    },
    auditLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        savedAudits.push(data);
        return data;
      },
    },
    outboxEvent: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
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
    controller: new WorkflowController(tenantContext),
    savedApprovals,
    savedAudits,
    savedEvents,
    updates,
    gradeUpdates,
  };
}

test("publishing queue contains only approved batches", async () => {
  let query: Record<string, unknown> | undefined;
  const db = {
    resultBatch: {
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
  const controller = new WorkflowController(tenantContext);

  assert.deepEqual(await controller.getPublishingQueue(), []);
  assert.deepEqual(query?.where, { status: "APPROVED" });
});

test("vetting rejection returns a batch to draft and records decision, audit, and outbox event", async () => {
  const state = createController("PENDING_VETTING");

  const result = await state.controller.vetBatch(
    batchId,
    { decision: "REJECT", reason: "Wrong class assignment" },
    { principal },
  );

  assert.equal(result.status, "DRAFT");
  assert.equal(state.updates.length, 1);
  assert.deepEqual(state.savedApprovals[0], {
    schoolId,
    batchId,
    stage: "VETTING",
    decision: "REJECTED",
    reason: "Wrong class assignment",
    actorId: principal.sub,
  });
  assert.equal(state.savedAudits.length, 1);
  assert.equal(state.savedEvents[0].eventType, "batch.vetting_rejected");
});

test("Gate 1 rejects an unassigned subject, class, and term scope", async () => {
  const db = {
    resultBatch: {
      findFirst: async () => ({
        id: batchId,
        status: "PENDING_VETTING",
        uploaderId,
        teacherAssignment: {
          subjectId: "subject-1",
          classArmId: "arm-1",
          termId: "term-1",
        },
      }),
      updateMany: async () => ({ count: 1 }),
    },
    vettingAssignment: {
      findFirst: async () => null,
    },
  };
  const tenantContext = {
    get client() {
      return db;
    },
  } as unknown as TenantContextService;
  const controller = new WorkflowController(tenantContext);

  await assert.rejects(
    controller.vetBatch(
      batchId,
      { decision: "APPROVE" },
      { principal },
    ),
    ForbiddenException,
  );
});

test("a batch uploader cannot approve their own batch", async () => {
  const state = createController("PENDING_APPROVAL");

  await assert.rejects(
    state.controller.decideApproval(
      batchId,
      { decision: "APPROVE" },
      { principal: { ...principal, role: "SCHOOL_ADMIN", sub: uploaderId } },
    ),
    ForbiddenException,
  );
  assert.equal(state.updates.length, 0);
});

test("rejection requires a reason", async () => {
  const state = createController("PENDING_APPROVAL");

  await assert.rejects(
    state.controller.decideApproval(
      batchId,
      { decision: "REJECT" },
      { principal: { ...principal, role: "SCHOOL_ADMIN" } },
    ),
    UnprocessableEntityException,
  );
  assert.equal(state.updates.length, 0);
});

test("an empty approved batch cannot be published", async () => {
  const state = createController("APPROVED", 0);

  await assert.rejects(
    state.controller.publishBatch(batchId, {
      principal: { ...principal, role: "SCHOOL_ADMIN" },
    }),
    ConflictException,
  );
  assert.equal(state.updates.length, 0);
});

test("a batch without an applicable grade boundary cannot be published", async () => {
  const state = createController("APPROVED", 1, 1, []);

  await assert.rejects(
    state.controller.publishBatch(batchId, {
      principal: { ...principal, role: "SCHOOL_ADMIN" },
    }),
    ConflictException,
  );
  assert.equal(state.gradeUpdates.length, 0);
  assert.equal(state.updates.length, 0);
});

test("publishing records the immutable publication transition", async () => {
  const state = createController("APPROVED");

  const result = await state.controller.publishBatch(batchId, {
    principal: { ...principal, role: "SCHOOL_ADMIN" },
  });

  assert.equal(result.status, "PUBLISHED");
  assert.deepEqual(state.gradeUpdates[0].data, { grade: "A" });
  assert.deepEqual(state.updates[0].data, { status: "PUBLISHED" });
  assert.equal(state.savedApprovals[0].decision, "PUBLISHED");
  assert.equal(state.savedEvents[0].eventType, "results.published");
});

test("a concurrent transition conflict writes no approval, audit, or event", async () => {
  const state = createController("PENDING_VETTING", 1, 0);

  await assert.rejects(
    state.controller.vetBatch(
      batchId,
      { decision: "APPROVE" },
      { principal },
    ),
    ConflictException,
  );
  assert.equal(state.savedApprovals.length, 0);
  assert.equal(state.savedAudits.length, 0);
  assert.equal(state.savedEvents.length, 0);
  assert.equal(state.gradeUpdates.length, 0);
});
