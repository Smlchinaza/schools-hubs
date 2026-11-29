import {
  Body,
  ConflictException,
  Controller,
  Get,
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

const sessionSchema = z
  .object({
    name: z.string().trim().min(4).max(20),
    startDate: z.iso.date(),
    endDate: z.iso.date(),
  })
  .refine((value) => value.startDate <= value.endDate, {
    message: "endDate must be on or after startDate",
    path: ["endDate"],
  });

const termSchema = z.object({
  name: z.string().trim().min(2).max(50),
  sequence: z.number().int().min(1).max(3),
});

const classSchema = z.object({
  name: z.string().trim().min(2).max(50),
});

const armSchema = z.object({
  name: z.string().trim().min(1).max(50),
});

function parseBody<T extends z.ZodType>(
  schema: T,
  body: unknown,
): z.output<T> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new UnprocessableEntityException({
      code: "VALIDATION_ERROR",
      details: parsed.error.flatten(),
    });
  }
  return parsed.data;
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

@Controller("api/v1/academic")
@UseGuards(AuthGuard, RolesGuard)
@Roles("SCHOOL_ADMIN")
export class AcademicController {
  constructor(private readonly tenantContext: TenantContextService) {}

  @Get("sessions")
  async listSessions() {
    return this.tenantContext.client.academicSession.findMany({
      where: { deletedAt: null },
      include: {
        terms: {
          where: { deletedAt: null },
          orderBy: { sequence: "asc" },
        },
      },
      orderBy: { startDate: "desc" },
    });
  }

  @Post("sessions")
  async createSession(
    @Body() body: unknown,
    @Req() request: { principal: AuthPrincipal },
  ) {
    const data = parseBody(sessionSchema, body);
    const db = this.tenantContext.client;
    try {
      const session = await db.academicSession.create({
        data: {
          schoolId: request.principal.schoolId!,
          name: data.name,
          startDate: new Date(`${data.startDate}T00:00:00.000Z`),
          endDate: new Date(`${data.endDate}T00:00:00.000Z`),
        },
      });
      await db.auditLog.create({
        data: {
          schoolId: request.principal.schoolId!,
          actorId: request.principal.sub,
          action: "academic.session.created",
          metadata: { sessionId: session.id, name: session.name },
        },
      });
      return session;
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException({
          code: "SESSION_ALREADY_EXISTS",
          message: "An academic session with this name already exists.",
        });
      }
      throw error;
    }
  }

  @Post("sessions/:sessionId/terms")
  async createTerm(
    @Param("sessionId") sessionId: string,
    @Body() body: unknown,
    @Req() request: { principal: AuthPrincipal },
  ) {
    const data = parseBody(termSchema, body);
    const schoolId = request.principal.schoolId!;
    const db = this.tenantContext.client;
    const session = await db.academicSession.findFirst({
      where: { id: sessionId, deletedAt: null },
      select: { id: true },
    });
    if (!session) {
      throw new NotFoundException({
        code: "SESSION_NOT_FOUND",
        message: "Academic session not found.",
      });
    }

    try {
      const term = await db.academicTerm.create({
        data: {
          schoolId,
          sessionId,
          name: data.name,
          sequence: data.sequence,
        },
      });
      await db.auditLog.create({
        data: {
          schoolId,
          actorId: request.principal.sub,
          action: "academic.term.created",
          metadata: { termId: term.id, sessionId, sequence: term.sequence },
        },
      });
      return term;
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException({
          code: "TERM_SEQUENCE_ALREADY_EXISTS",
          message: "This session already has a term with that sequence.",
        });
      }
      throw error;
    }
  }

  @Get("classes")
  async listClasses() {
    return this.tenantContext.client.schoolClass.findMany({
      where: { deletedAt: null },
      include: {
        arms: { where: { deletedAt: null }, orderBy: { name: "asc" } },
      },
      orderBy: { name: "asc" },
    });
  }

  @Post("classes")
  async createClass(
    @Body() body: unknown,
    @Req() request: { principal: AuthPrincipal },
  ) {
    const data = parseBody(classSchema, body);
    const schoolId = request.principal.schoolId!;
    try {
      const schoolClass = await this.tenantContext.client.schoolClass.create({
        data: { schoolId, name: data.name },
      });
      await this.tenantContext.client.auditLog.create({
        data: {
          schoolId,
          actorId: request.principal.sub,
          action: "academic.class.created",
          metadata: { classId: schoolClass.id, name: schoolClass.name },
        },
      });
      return schoolClass;
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException({
          code: "CLASS_ALREADY_EXISTS",
          message: "A class with this name already exists.",
        });
      }
      throw error;
    }
  }

  @Post("classes/:classId/arms")
  async createArm(
    @Param("classId") classId: string,
    @Body() body: unknown,
    @Req() request: { principal: AuthPrincipal },
  ) {
    const data = parseBody(armSchema, body);
    const schoolId = request.principal.schoolId!;
    const db = this.tenantContext.client;
    const schoolClass = await db.schoolClass.findFirst({
      where: { id: classId, deletedAt: null },
      select: { id: true },
    });
    if (!schoolClass) {
      throw new NotFoundException({
        code: "CLASS_NOT_FOUND",
        message: "Class not found.",
      });
    }

    try {
      const arm = await db.classArm.create({
        data: { schoolId, classId, name: data.name },
      });
      await db.auditLog.create({
        data: {
          schoolId,
          actorId: request.principal.sub,
          action: "academic.class_arm.created",
          metadata: { classId, armId: arm.id, name: arm.name },
        },
      });
      return arm;
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException({
          code: "CLASS_ARM_ALREADY_EXISTS",
          message: "An arm with this name already exists in the class.",
        });
      }
      throw error;
    }
  }
}
