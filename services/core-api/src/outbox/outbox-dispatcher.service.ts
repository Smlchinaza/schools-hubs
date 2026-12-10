import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { TenantContextService } from "../tenant/tenant-context.service";
import { OutboxPublisher, type OutboxMessage } from "./outbox.publisher";
import { SmsNotificationService } from "../notifications/sms.service";

const WORKER_CONTEXT_ID = "00000000-0000-4000-8000-000000000001";
const POLL_INTERVAL_MS = 1_000;
const CLAIM_BATCH_SIZE = 50;
const LEASE_TIMEOUT = "5 minutes";
const MAX_ATTEMPTS = 8;
const BASE_RETRY_DELAY_MS = 1_000;
const MAX_RETRY_DELAY_MS = 5 * 60 * 1_000;
const MAX_ERROR_LENGTH = 2_000;

type ClaimedOutboxEvent = OutboxMessage & { attemptCount: number };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

@Injectable()
export class OutboxDispatcherService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxDispatcherService.name);
  private running = false;
  private loopTask: Promise<void> | undefined;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(OutboxPublisher)
    private readonly publisher: OutboxPublisher,
    @Optional()
    @Inject(SmsNotificationService)
    private readonly smsNotifications?: SmsNotificationService,
  ) {}

  onModuleInit(): void {
    if (!this.publisher.isEnabled) {
      this.logger.warn(
        "Outbox dispatch is disabled because OUTBOX_RABBITMQ_URL is not configured.",
      );
      return;
    }
    this.running = true;
    this.loopTask = this.run();
  }

  async onModuleDestroy(): Promise<void> {
    this.running = false;
    await this.loopTask;
  }

  async dispatchOnce(): Promise<number> {
    if (!this.publisher.isEnabled) return 0;
    await this.publisher.ensureConnected();
    const schools = await this.prisma.school.findMany({
      select: { id: true },
      orderBy: { id: "asc" },
    });
    let publishedCount = 0;
    for (const school of schools) {
      publishedCount += await this.dispatchSchool(school.id);
      if (this.smsNotifications?.isEnabled) {
        await this.smsNotifications.dispatchPending(school.id);
      }
    }
    return publishedCount;
  }

  private async run(): Promise<void> {
    while (this.running) {
      try {
        await this.dispatchOnce();
      } catch (error) {
        this.logger.error(`Outbox poll failed: ${errorMessage(error)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
  }

  private async dispatchSchool(schoolId: string): Promise<number> {
    const events = await this.tenantContext.run(
      schoolId,
      WORKER_CONTEXT_ID,
      (tx) => this.claimEvents(tx, schoolId),
    );
    let publishedCount = 0;
    for (const event of events) {
      try {
        await this.publisher.publish(event);
        const markedProcessed = await this.tenantContext.run(
          schoolId,
          WORKER_CONTEXT_ID,
          (tx) =>
            tx.outboxEvent.updateMany({
              where: { id: event.id, processedAt: null },
              data: { processedAt: new Date(), lockedAt: null, lastError: null },
            }),
        );
        if (markedProcessed.count === 1) {
          publishedCount += 1;
          if (
            event.eventType === "results.published" &&
            this.smsNotifications?.isEnabled
          ) {
            await this.smsNotifications.enqueueResultPublished(
              schoolId,
              event.id,
              event.aggregateId,
            );
          }
        } else {
          this.logger.warn(
            `Outbox event ${event.id} was already processed by another worker.`,
          );
        }
      } catch (error) {
        await this.scheduleRetry(schoolId, event, error);
      }
    }
    return publishedCount;
  }

  private async claimEvents(
    tx: Prisma.TransactionClient,
    schoolId: string,
  ): Promise<ClaimedOutboxEvent[]> {
    return tx.$queryRaw<ClaimedOutboxEvent[]>`
      WITH candidates AS (
        SELECT id
        FROM outbox_events
        WHERE school_id = ${schoolId}::uuid
          AND processed_at IS NULL
          AND failed_at IS NULL
          AND available_at <= NOW()
          AND (
            locked_at IS NULL
            OR locked_at < NOW() - ${LEASE_TIMEOUT}::interval
          )
        ORDER BY created_at, id
        LIMIT ${CLAIM_BATCH_SIZE}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE outbox_events AS event
      SET locked_at = NOW(),
          attempt_count = event.attempt_count + 1,
          last_error = NULL
      FROM candidates
      WHERE event.id = candidates.id
      RETURNING
        event.id,
        event.school_id AS "schoolId",
        event.aggregate_type AS "aggregateType",
        event.aggregate_id AS "aggregateId",
        event.event_type AS "eventType",
        event.payload,
        event.created_at AS "createdAt",
        event.attempt_count AS "attemptCount"
    `;
  }

  private async scheduleRetry(
    schoolId: string,
    event: ClaimedOutboxEvent,
    error: unknown,
  ): Promise<void> {
    const message = errorMessage(error).slice(0, MAX_ERROR_LENGTH);
    const failed = event.attemptCount >= MAX_ATTEMPTS;
    const delay = Math.min(
      BASE_RETRY_DELAY_MS * 2 ** (event.attemptCount - 1),
      MAX_RETRY_DELAY_MS,
    );
    const updated = await this.tenantContext.run(
      schoolId,
      WORKER_CONTEXT_ID,
      (tx) =>
        tx.outboxEvent.updateMany({
          where: { id: event.id, processedAt: null },
          data: {
            lockedAt: null,
            lastError: message,
            availableAt: new Date(Date.now() + delay),
            ...(failed ? { failedAt: new Date() } : {}),
          },
        }),
    );
    if (updated.count !== 1) {
      this.logger.warn(
        `Could not reschedule outbox event ${event.id}; it may already be processed.`,
      );
      return;
    }
    if (failed) {
      this.logger.error(
        `Outbox event ${event.id} reached ${MAX_ATTEMPTS} attempts and was marked failed: ${message}`,
      );
    } else {
      this.logger.error(
        `Outbox event ${event.id} failed and will be retried: ${message}`,
      );
    }
  }
}
