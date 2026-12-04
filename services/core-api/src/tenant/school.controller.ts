import { Body, Controller, Inject, Post, Req, UnprocessableEntityException, UseGuards } from "@nestjs/common";
import argon2 from "argon2";
import { z } from "zod";
import { AuthGuard } from "../auth/auth.guard";
import { Roles } from "../auth/roles.decorator";
import { RolesGuard } from "../auth/roles.guard";
import type { AuthPrincipal } from "../auth/auth.types";
import { TenantContextService } from "./tenant-context.service";

const onboardingSchema = z.object({
  name: z.string().trim().min(2).max(200),
  state: z.string().trim().min(2).max(100),
  adminName: z.string().trim().min(2).max(200),
  adminEmail: z.string().email().transform((value) => value.toLowerCase()),
  adminPassword: z.string().min(12).max(128),
});

@Controller("api/v1/schools")
@UseGuards(AuthGuard, RolesGuard)
export class SchoolController {
  constructor(
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
  ) {}

  @Post()
  @Roles("PLATFORM_ADMIN")
  async onboard(
    @Body() body: unknown,
    @Req() request: { principal: AuthPrincipal },
  ) {
    const parsed = onboardingSchema.safeParse(body);
    if (!parsed.success) {
      throw new UnprocessableEntityException({
        code: "VALIDATION_ERROR",
        details: parsed.error.flatten(),
      });
    }

    const passwordHash = await argon2.hash(parsed.data.adminPassword);
    const db = this.tenantContext.client;
    const existing = await db.user.findUnique({
      where: { email: parsed.data.adminEmail },
    });
    if (existing) {
      throw new UnprocessableEntityException({
        code: "EMAIL_IN_USE",
        message: "An account with this email already exists.",
      });
    }

    const school = await db.school.create({
      data: {
        name: parsed.data.name,
        state: parsed.data.state,
        subscriptionStatus: "TRIAL",
      },
    });
    const admin = await db.user.create({
      data: {
        schoolId: school.id,
        name: parsed.data.adminName,
        email: parsed.data.adminEmail,
        passwordHash,
        role: "SCHOOL_ADMIN",
      },
      select: {
        id: true,
        schoolId: true,
        name: true,
        email: true,
        role: true,
      },
    });
    await db.auditLog.create({
      data: {
        schoolId: school.id,
        actorId: request.principal.sub,
        action: "school.onboarded",
        metadata: { schoolName: school.name },
      },
    });
    return { school, admin };
  }
}
