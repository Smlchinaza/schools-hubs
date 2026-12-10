import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { TenantContextService } from "../tenant/tenant-context.service";
import { TermiiSmsProvider, type SmsProvider } from "./sms.provider";

const MAX_ATTEMPTS = 6;

@Injectable()
export class SmsNotificationService {
  private readonly logger = new Logger(SmsNotificationService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService) private readonly tenantContext: TenantContextService,
    @Optional() @Inject(TermiiSmsProvider) private readonly provider: SmsProvider = new TermiiSmsProvider(),
  ) {}

  get isEnabled(): boolean {
    return this.provider.isEnabled;
  }

  async enqueueResultPublished(
    schoolId: string,
    eventId: string,
    aggregateId: string,
  ): Promise<number> {
    if (!this.provider.isEnabled) return 0;
    return this.tenantContext.run(schoolId, "00000000-0000-4000-8000-000000000001", async (tx) => {
      const batch = await tx.resultBatch.findUnique({
        where: { schoolId_id: { schoolId, id: aggregateId } },
        include: {
          entries: {
            select: { studentId: true },
            distinct: ["studentId"],
          },
        },
      });
      if (!batch) return 0;
      const studentIds = batch.entries.map((entry) => entry.studentId);
      const links = await tx.parentLink.findMany({
        where: { studentId: { in: studentIds } },
        include: { parent: { select: { phone: true } }, student: { select: { name: true } } },
      });
      let created = 0;
      for (const link of links) {
        if (!link.parent.phone) continue;
        const delivery = await tx.smsDelivery.upsert({
          where: {
            schoolId_eventId_phone: {
              schoolId,
              eventId,
              phone: link.parent.phone,
            },
          },
          update: {},
          create: {
            schoolId,
            eventId,
            phone: link.parent.phone,
            message: `${link.student.name}'s results have been published. Sign in to the parent portal to view the report card.`,
          },
        });
        if (delivery.status !== "SENT") created += 1;
      }
      return created;
    });
  }

  async dispatchPending(schoolId: string): Promise<number> {
    if (!this.provider.isEnabled) return 0;
    return this.tenantContext.run(schoolId, "00000000-0000-4000-8000-000000000001", async (tx) => {
      const deliveries = await tx.smsDelivery.findMany({
        where: {
          status: { in: ["PENDING", "FAILED"] },
          nextAttemptAt: { lte: new Date() },
          attemptCount: { lt: MAX_ATTEMPTS },
        },
        orderBy: { createdAt: "asc" },
        take: 50,
      });
      let sent = 0;
      for (const delivery of deliveries) {
        await tx.smsDelivery.update({
          where: { id: delivery.id },
          data: { attemptCount: { increment: 1 }, lastError: null },
        });
        try {
          const result = await this.provider.send(delivery.phone, delivery.message);
          await tx.smsDelivery.update({
            where: { id: delivery.id },
            data: {
              status: "SENT",
              providerMessageId: result.providerMessageId,
              sentAt: new Date(),
              lastError: null,
            },
          });
          sent += 1;
        } catch (error) {
          const attemptCount = delivery.attemptCount + 1;
          const delay = Math.min(60_000 * 2 ** (attemptCount - 1), 30 * 60_000);
          const message = error instanceof Error ? error.message : String(error);
          await tx.smsDelivery.update({
            where: { id: delivery.id },
            data: {
              status: attemptCount >= MAX_ATTEMPTS ? "FAILED" : "PENDING",
              nextAttemptAt: new Date(Date.now() + delay),
              lastError: message.slice(0, 2000),
            },
          });
          this.logger.error(`SMS delivery ${delivery.id} failed: ${message}`);
        }
      }
      return sent;
    });
  }
}
