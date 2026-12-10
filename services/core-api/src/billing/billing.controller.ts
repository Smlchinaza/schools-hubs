import { Body, Controller, Inject, Post, Req, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { AuthGuard } from "../auth/auth.guard";
import { Roles } from "../auth/roles.decorator";
import { RolesGuard } from "../auth/roles.guard";
import type { AuthPrincipal } from "../auth/auth.types";
import { BillingService } from "./billing.service";

const invoiceSchema = z.object({
  amountKobo: z.number().int().positive(),
  idempotencyKey: z.string().min(8).max(200),
});

@Controller("api/v1/billing")
@UseGuards(AuthGuard, RolesGuard)
export class BillingController {
  constructor(@Inject(BillingService) private readonly billing: BillingService) {}

  @Post("invoices")
  @Roles("SCHOOL_ADMIN")
  create(@Body() body: unknown, @Req() request: { principal: AuthPrincipal }) {
    const parsed = invoiceSchema.parse(body);
    return this.billing.createInvoice(parsed.amountKobo, parsed.idempotencyKey, request.principal);
  }
}
