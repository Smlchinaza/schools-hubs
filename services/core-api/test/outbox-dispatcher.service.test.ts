import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import type { PrismaService } from "../src/prisma/prisma.service";
import type { TenantContextService } from "../src/tenant/tenant-context.service";
import {
  OutboxDispatcherService,
} from "../src/outbox/outbox-dispatcher.service";
import {
  OutboxPublisher,
  type OutboxMessage,
} from "../src/outbox/outbox.publisher";

const schoolId = "10000000-0000-4000-8000-000000000001";

function createDispatcher(attemptCount: number, publishError?: Error) {
  const event: OutboxMessage & { attemptCount: number } = {
    id: "20000000-0000-4000-8000-000000000002",
    schoolId,
    aggregateType: "ResultVersion",
    aggregateId: "30000000-0000-4000-8000-000000000003",
    eventType: "result.correction.approved",
    payload: { resultVersionId: "40000000-0000-4000-8000-000000000004" },
    createdAt: new Date("2026-12-06T12:00:00.000Z"),
    attemptCount,
  };
  const updates: Array<Record<string, unknown>> = [];
  const publishedIds: string[] = [];
  let connectionChecks = 0;
  const tx = {
    $queryRaw: async () => [event],
    outboxEvent: {
      updateMany: async ({ data }: { data: Record<string, unknown> }) => {
        updates.push(data);
        return { count: 1 };
      },
    },
  };
  const tenantContext = {
    run: async <T>(
      _schoolId: string,
      _userId: string,
      work: (transaction: Prisma.TransactionClient) => Promise<T>,
    ) => work(tx as unknown as Prisma.TransactionClient),
  } as unknown as TenantContextService;
  const prisma = {
    school: {
      findMany: async () => [{ id: schoolId }],
    },
  } as unknown as PrismaService;
  const publisher = {
    isEnabled: true,
    ensureConnected: async () => {
      connectionChecks += 1;
    },
    publish: async (message: OutboxMessage) => {
      publishedIds.push(message.id);
      if (publishError) throw publishError;
    },
  } as unknown as OutboxPublisher;
  return {
    dispatcher: new OutboxDispatcherService(prisma, tenantContext, publisher),
    updates,
    publishedIds,
    get connectionChecks() {
      return connectionChecks;
    },
  };
}

test("outbox event is marked processed only after publisher confirmation", async () => {
  const state = createDispatcher(1);

  const publishedCount = await state.dispatcher.dispatchOnce();

  assert.equal(publishedCount, 1);
  assert.equal(state.connectionChecks, 1);
  assert.deepEqual(state.publishedIds, [
    "20000000-0000-4000-8000-000000000002",
  ]);
  assert.ok(state.updates[0].processedAt instanceof Date);
  assert.equal(state.updates[0].lockedAt, null);
});

test("failed publish releases the lease and schedules a retry", async () => {
  const state = createDispatcher(1, new Error("Broker unavailable"));

  const publishedCount = await state.dispatcher.dispatchOnce();

  assert.equal(publishedCount, 0);
  assert.equal(state.updates.length, 1);
  assert.equal(state.updates[0].lockedAt, null);
  assert.equal(state.updates[0].lastError, "Broker unavailable");
  assert.ok(state.updates[0].availableAt instanceof Date);
  assert.equal(state.updates[0].failedAt, undefined);
  assert.equal(state.updates[0].processedAt, undefined);
});

test("event reaching the retry limit is marked failed for operator review", async () => {
  const state = createDispatcher(8, new Error("Permanent broker failure"));

  await state.dispatcher.dispatchOnce();

  assert.ok(state.updates[0].failedAt instanceof Date);
  assert.equal(state.updates[0].lastError, "Permanent broker failure");
});
