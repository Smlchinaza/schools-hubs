import { Inject, Injectable, ConflictException } from "@nestjs/common";
import type { AuthPrincipal } from "../auth/auth.types";
import { TenantContextService } from "../tenant/tenant-context.service";

@Injectable()
export class BillingService {
  constructor(@Inject(TenantContextService) private readonly tenantContext: TenantContextService) {}

  async createInvoice(amountKobo: number, idempotencyKey: string, principal: AuthPrincipal) {
    if (!Number.isInteger(amountKobo) || amountKobo <= 0) throw new ConflictException("Amount must be positive kobo.");
    if (!principal.schoolId) throw new ConflictException("Authenticated school context is required.");
    return this.tenantContext.run(principal.schoolId, principal.sub, async (tx) => {
      const existing = await tx.billingInvoice.findUnique({
        where: {
          schoolId_idempotencyKey: {
            schoolId: principal.schoolId!,
            idempotencyKey,
          },
        },
      });
      if (existing) return existing;
      let providerRef: string | undefined;
      const secret = process.env.PAYSTACK_SECRET_KEY;
      if (secret) {
        const school = await tx.school.findUnique({ where: { id: principal.schoolId! }, select: { name: true } });
        const response = await fetch("https://api.paystack.co/transaction/initialize", {
          method: "POST",
          headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            email: principal.email,
            amount: amountKobo,
            currency: "NGN",
            reference: idempotencyKey,
            metadata: { school: school?.name, schoolId: principal.schoolId },
          }),
          signal: AbortSignal.timeout(15_000),
        });
        if (!response.ok) throw new ConflictException(`Paystack initialization failed (${response.status}).`);
        const body = (await response.json()) as { data?: { reference?: string } };
        providerRef = body.data?.reference;
      }
      return tx.billingInvoice.create({
        data: {
          schoolId: principal.schoolId!,
          amountKobo,
          provider: "PAYSTACK",
          providerRef,
          idempotencyKey,
        },
      });
    });
  }
}
