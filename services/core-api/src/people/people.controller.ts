import {
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
  UnprocessableEntityException,
  UseGuards,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { AuthGuard } from "../auth/auth.guard";
import { Roles } from "../auth/roles.decorator";
import { RolesGuard } from "../auth/roles.guard";
import type { AuthPrincipal } from "../auth/auth.types";
import { TenantContextService } from "../tenant/tenant-context.service";

const linkAccountSchema = z.object({ userId: z.uuid() });

@Controller("api/v1/people")
@UseGuards(AuthGuard, RolesGuard)
@Roles("SCHOOL_ADMIN")
export class PeopleController {
  constructor(
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
  ) {}

  @Get("teachers")
  async listTeachers() {
    return this.tenantContext.client.teacher.findMany({
      where: { deletedAt: null },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
      },
      orderBy: { name: "asc" },
    });
  }

  @Get("subject-teacher-accounts")
  async listUnlinkedSubjectTeacherAccounts() {
    return this.listUnlinkedAccounts("SUBJECT_TEACHER");
  }

  @Get("form-teacher-accounts")
  async listUnlinkedFormTeacherAccounts() {
    return this.listUnlinkedAccounts("FORM_TEACHER");
  }

  private async listUnlinkedAccounts(role: "SUBJECT_TEACHER" | "FORM_TEACHER") {
    const db = this.tenantContext.client;
    const linkedTeachers = await db.teacher.findMany({
      where: { userId: { not: null } },
      select: { userId: true },
    });
    const linkedUserIds = linkedTeachers.flatMap((teacher) =>
      teacher.userId ? [teacher.userId] : [],
    );
    return db.user.findMany({
      where: {
        role,
        isActive: true,
        deletedAt: null,
        id: { notIn: linkedUserIds },
      },
      select: { id: true, name: true, email: true },
      orderBy: { name: "asc" },
    });
  }

  @Post("teachers/:teacherId/link-account")
  async linkTeacherAccount(
    @Param("teacherId") teacherId: string,
    @Body() body: unknown,
    @Req() request: { principal: AuthPrincipal },
  ) {
    const parsedBody = linkAccountSchema.safeParse(body);
    if (!parsedBody.success) {
      throw new UnprocessableEntityException({
        code: "VALIDATION_ERROR",
        details: parsedBody.error.flatten(),
      });
    }
    return this.linkTeacherToRole(
      teacherId,
      parsedBody.data.userId,
      "SUBJECT_TEACHER",
      request.principal,
    );
  }

  @Post("teachers/:teacherId/link-form-teacher-account")
  async linkFormTeacherAccount(
    @Param("teacherId") teacherId: string,
    @Body() body: unknown,
    @Req() request: { principal: AuthPrincipal },
  ) {
    const parsedBody = linkAccountSchema.safeParse(body);
    if (!parsedBody.success) {
      throw new UnprocessableEntityException({
        code: "VALIDATION_ERROR",
        details: parsedBody.error.flatten(),
      });
    }
    return this.linkTeacherToRole(
      teacherId,
      parsedBody.data.userId,
      "FORM_TEACHER",
      request.principal,
    );
  }

  private async linkTeacherToRole(
    teacherId: string,
    userId: string,
    role: "SUBJECT_TEACHER" | "FORM_TEACHER",
    principal: AuthPrincipal,
  ) {
    const schoolId = principal.schoolId!;
    const db = this.tenantContext.client;
    const [teacher, user] = await Promise.all([
      db.teacher.findFirst({
        where: { id: teacherId, deletedAt: null },
        select: { id: true, userId: true },
      }),
      db.user.findFirst({
        where: {
          id: userId,
          role,
          isActive: true,
          deletedAt: null,
        },
        select: { id: true },
      }),
    ]);
    if (!teacher || !user) {
      throw new NotFoundException({
        code: "TEACHER_OR_ACCOUNT_NOT_FOUND",
        message: "Teacher profile or active account with the required role was not found.",
      });
    }
    if (teacher.userId && teacher.userId !== user.id) {
      throw new ConflictException({
        code: "TEACHER_ACCOUNT_ALREADY_LINKED",
        message: "This teacher profile is already linked to an account.",
      });
    }

    try {
      const linkedTeacher = await db.teacher.update({
        where: { schoolId_id: { schoolId, id: teacherId } },
        data: { userId: user.id },
        select: { id: true, userId: true },
      });
      await db.auditLog.create({
        data: {
          schoolId,
          actorId: principal.sub,
          action: "people.teacher_account.linked",
          metadata: { teacherId: linkedTeacher.id, userId: linkedTeacher.userId },
        },
      });
      return linkedTeacher;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ConflictException({
          code: "ACCOUNT_ALREADY_LINKED",
          message: "This account is already linked to another teacher profile.",
        });
      }
      throw error;
    }
  }
}
