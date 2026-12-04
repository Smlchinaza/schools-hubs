import {
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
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

const subjectSchema = z.object({
  name: z.string().trim().min(2).max(100),
  code: z
    .string()
    .trim()
    .min(1)
    .max(20)
    .transform((value) => value.toUpperCase())
    .optional(),
});

const teacherAssignmentSchema = z.object({
  teacherId: z.uuid(),
  subjectId: z.uuid(),
  classArmId: z.uuid(),
  termId: z.uuid(),
});

const formTeacherAssignmentSchema = z.object({
  teacherId: z.uuid(),
  classArmId: z.uuid(),
  sessionId: z.uuid(),
});

const vettingAssignmentSchema = z.object({
  userId: z.uuid(),
  subjectId: z.uuid(),
  classArmId: z.uuid(),
  termId: z.uuid(),
});

const decimalScoreSchema = z
  .number()
  .refine(
    (value) => Number(value.toFixed(2)) === value,
    "Use at most two decimal places.",
  );

const gradingSchemeSchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    components: z
      .array(
        z.object({
          code: z.string().trim().min(1).max(20).transform((value) => value.toUpperCase()),
          name: z.string().trim().min(2).max(100),
          maxScore: decimalScoreSchema.positive().max(1000),
          weight: decimalScoreSchema.positive().max(100),
        }),
      )
      .min(1)
      .max(20),
    gradeBoundaries: z
      .array(
        z.object({
          grade: z.string().trim().min(1).max(10).transform((value) => value.toUpperCase()),
          minimumScore: decimalScoreSchema.min(0).max(100),
        }),
      )
      .min(1)
      .max(30),
  })
  .superRefine((scheme, context) => {
    const weightTotal = scheme.components.reduce(
      (total, component) => total + component.weight,
      0,
    );
    if (Math.round(weightTotal * 100) !== 10_000) {
      context.addIssue({
        code: "custom",
        message: "Assessment component weights must total 100.",
        path: ["components"],
      });
    }

    const componentCodes = scheme.components.map((component) => component.code);
    if (new Set(componentCodes).size !== componentCodes.length) {
      context.addIssue({
        code: "custom",
        message: "Assessment component codes must be unique.",
        path: ["components"],
      });
    }
    if (componentCodes.includes("ADMISSION_NUMBER")) {
      context.addIssue({
        code: "custom",
        message: "ADMISSION_NUMBER is reserved for the result-import student identifier.",
        path: ["components"],
      });
    }

    const grades = scheme.gradeBoundaries.map((boundary) => boundary.grade);
    if (new Set(grades).size !== grades.length) {
      context.addIssue({
        code: "custom",
        message: "Grade labels must be unique.",
        path: ["gradeBoundaries"],
      });
    }
    if (scheme.gradeBoundaries[0]?.minimumScore !== 0) {
      context.addIssue({
        code: "custom",
        message: "The first grade boundary must start at zero.",
        path: ["gradeBoundaries", 0, "minimumScore"],
      });
    }
    for (let index = 1; index < scheme.gradeBoundaries.length; index += 1) {
      if (
        scheme.gradeBoundaries[index].minimumScore <=
        scheme.gradeBoundaries[index - 1].minimumScore
      ) {
        context.addIssue({
          code: "custom",
          message: "Grade boundaries must be in strictly ascending order.",
          path: ["gradeBoundaries", index, "minimumScore"],
        });
      }
    }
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
  constructor(
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
  ) {}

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

  @Get("subjects")
  async listSubjects() {
    return this.tenantContext.client.subject.findMany({
      where: { deletedAt: null },
      orderBy: { name: "asc" },
    });
  }

  @Post("subjects")
  async createSubject(
    @Body() body: unknown,
    @Req() request: { principal: AuthPrincipal },
  ) {
    const data = parseBody(subjectSchema, body);
    const schoolId = request.principal.schoolId!;
    const db = this.tenantContext.client;
    try {
      const subject = await db.subject.create({
        data: { schoolId, ...data },
      });
      await db.auditLog.create({
        data: {
          schoolId,
          actorId: request.principal.sub,
          action: "academic.subject.created",
          metadata: {
            subjectId: subject.id,
            name: subject.name,
            code: subject.code,
          },
        },
      });
      return subject;
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException({
          code: "SUBJECT_ALREADY_EXISTS",
          message: "A subject with this name or code already exists.",
        });
      }
      throw error;
    }
  }

  @Get("teacher-assignments")
  @Roles("SCHOOL_ADMIN", "SUBJECT_TEACHER")
  async listTeacherAssignments(
    @Query("termId") termId: string | undefined,
    @Req() request: { principal: AuthPrincipal },
  ) {
    let termFilter: { termId?: string } = {};
    if (termId !== undefined) {
      const parsedTermId = z.uuid().safeParse(termId);
      if (!parsedTermId.success) {
        throw new UnprocessableEntityException({
          code: "VALIDATION_ERROR",
          message: "termId must be a UUID.",
        });
      }
      termFilter = { termId: parsedTermId.data };
    }
    return this.tenantContext.client.teacherAssignment.findMany({
      where: {
        deletedAt: null,
        ...termFilter,
        ...(request.principal.role === "SUBJECT_TEACHER"
          ? {
              teacher: {
                userId: request.principal.sub,
                deletedAt: null,
              },
            }
          : {}),
      },
      include: {
        teacher: { select: { id: true, name: true, email: true } },
        subject: { select: { id: true, name: true, code: true } },
        classArm: {
          select: {
            id: true,
            name: true,
            schoolClass: { select: { id: true, name: true } },
          },
        },
        term: {
          select: {
            id: true,
            name: true,
            sequence: true,
            session: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: [{ termId: "asc" }, { classArmId: "asc" }, { subjectId: "asc" }],
    });
  }

  @Post("teacher-assignments")
  async createTeacherAssignment(
    @Body() body: unknown,
    @Req() request: { principal: AuthPrincipal },
  ) {
    const data = parseBody(teacherAssignmentSchema, body);
    const schoolId = request.principal.schoolId!;
    const db = this.tenantContext.client;
    const [teacher, subject, classArm, term] = await Promise.all([
      db.teacher.findFirst({
        where: { id: data.teacherId, deletedAt: null },
        select: { id: true },
      }),
      db.subject.findFirst({
        where: { id: data.subjectId, deletedAt: null },
        select: { id: true },
      }),
      db.classArm.findFirst({
        where: { id: data.classArmId, deletedAt: null },
        select: { id: true },
      }),
      db.academicTerm.findFirst({
        where: { id: data.termId, deletedAt: null },
        select: { id: true },
      }),
    ]);
    if (!teacher || !subject || !classArm || !term) {
      throw new NotFoundException({
        code: "ASSIGNMENT_REFERENCE_NOT_FOUND",
        message: "One or more assignment references were not found.",
      });
    }

    try {
      const assignment = await db.teacherAssignment.create({
        data: { schoolId, ...data },
      });
      await db.auditLog.create({
        data: {
          schoolId,
          actorId: request.principal.sub,
          action: "academic.teacher_assignment.created",
          metadata: {
            assignmentId: assignment.id,
            teacherId: assignment.teacherId,
            subjectId: assignment.subjectId,
            classArmId: assignment.classArmId,
            termId: assignment.termId,
          },
        },
      });
      return assignment;
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException({
          code: "TEACHER_ASSIGNMENT_ALREADY_EXISTS",
          message: "This teacher is already assigned to this subject, class, and term.",
        });
      }
      throw error;
    }
  }

  @Get("vetting-assignments")
  async listVettingAssignments() {
    return this.tenantContext.client.vettingAssignment.findMany({
      include: {
        user: { select: { id: true, name: true, email: true, role: true } },
        subject: { select: { id: true, name: true, code: true } },
        classArm: {
          select: {
            id: true,
            name: true,
            schoolClass: { select: { id: true, name: true } },
          },
        },
        term: {
          select: {
            id: true,
            name: true,
            sequence: true,
            session: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: [{ termId: "asc" }, { classArmId: "asc" }, { subjectId: "asc" }],
    });
  }

  @Post("vetting-assignments")
  async createVettingAssignment(
    @Body() body: unknown,
    @Req() request: { principal: AuthPrincipal },
  ) {
    const data = parseBody(vettingAssignmentSchema, body);
    const schoolId = request.principal.schoolId!;
    const db = this.tenantContext.client;
    const [user, subject, classArm, term] = await Promise.all([
      db.user.findFirst({
        where: { id: data.userId, isActive: true, deletedAt: null },
        select: { id: true, role: true },
      }),
      db.subject.findFirst({
        where: { id: data.subjectId, deletedAt: null },
        select: { id: true },
      }),
      db.classArm.findFirst({
        where: { id: data.classArmId, deletedAt: null },
        select: { id: true },
      }),
      db.academicTerm.findFirst({
        where: { id: data.termId, deletedAt: null },
        select: { id: true },
      }),
    ]);
    if (
      !user ||
      (user.role !== "EXAM_OFFICER" && user.role !== "HOD") ||
      !subject ||
      !classArm ||
      !term
    ) {
      throw new NotFoundException({
        code: "VETTING_ASSIGNMENT_REFERENCE_NOT_FOUND",
        message: "An active Exam Officer or HOD and scoped academic references are required.",
      });
    }
    try {
      const assignment = await db.vettingAssignment.create({
        data: { schoolId, ...data },
      });
      await db.auditLog.create({
        data: {
          schoolId,
          actorId: request.principal.sub,
          action: "academic.vetting_assignment.created",
          metadata: {
            assignmentId: assignment.id,
            userId: assignment.userId,
            subjectId: assignment.subjectId,
            classArmId: assignment.classArmId,
            termId: assignment.termId,
          },
        },
      });
      return assignment;
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException({
          code: "VETTING_ASSIGNMENT_ALREADY_EXISTS",
          message: "This officer is already assigned to this subject, class arm, and term.",
        });
      }
      throw error;
    }
  }

  @Get("form-teacher-assignments")
  async listFormTeacherAssignments() {
    return this.tenantContext.client.formTeacherAssignment.findMany({
      include: {
        teacher: { select: { id: true, name: true, email: true } },
        classArm: {
          select: {
            id: true,
            name: true,
            schoolClass: { select: { id: true, name: true } },
          },
        },
        session: { select: { id: true, name: true } },
      },
      orderBy: [{ sessionId: "asc" }, { classArmId: "asc" }],
    });
  }

  @Post("form-teacher-assignments")
  async createFormTeacherAssignment(
    @Body() body: unknown,
    @Req() request: { principal: AuthPrincipal },
  ) {
    const data = parseBody(formTeacherAssignmentSchema, body);
    const schoolId = request.principal.schoolId!;
    const db = this.tenantContext.client;
    const [teacher, classArm, session] = await Promise.all([
      db.teacher.findFirst({
        where: { id: data.teacherId, deletedAt: null },
        select: {
          id: true,
          user: {
            select: { role: true, isActive: true, deletedAt: true },
          },
        },
      }),
      db.classArm.findFirst({
        where: { id: data.classArmId, deletedAt: null },
        select: { id: true },
      }),
      db.academicSession.findFirst({
        where: { id: data.sessionId, deletedAt: null },
        select: { id: true },
      }),
    ]);
    if (
      !teacher ||
      !teacher.user ||
      teacher.user.role !== "FORM_TEACHER" ||
      !teacher.user.isActive ||
      teacher.user.deletedAt ||
      !classArm ||
      !session
    ) {
      throw new NotFoundException({
        code: "FORM_TEACHER_ASSIGNMENT_REFERENCE_NOT_FOUND",
        message:
          "An active linked form teacher, class arm, and session are required.",
      });
    }

    try {
      const assignment = await db.formTeacherAssignment.create({
        data: { schoolId, ...data },
      });
      await db.auditLog.create({
        data: {
          schoolId,
          actorId: request.principal.sub,
          action: "academic.form_teacher_assignment.created",
          metadata: {
            assignmentId: assignment.id,
            teacherId: assignment.teacherId,
            classArmId: assignment.classArmId,
            sessionId: assignment.sessionId,
          },
        },
      });
      return assignment;
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException({
          code: "FORM_TEACHER_ASSIGNMENT_ALREADY_EXISTS",
          message: "This class already has a form teacher for the session.",
        });
      }
      throw error;
    }
  }

  @Get("grading-schemes")
  @Roles("SCHOOL_ADMIN", "SUBJECT_TEACHER")
  async listGradingSchemes() {
    return this.tenantContext.client.gradingScheme.findMany({
      where: { deletedAt: null },
      include: {
        components: { orderBy: { sequence: "asc" } },
        gradeBoundaries: { orderBy: { sequence: "asc" } },
      },
      orderBy: { name: "asc" },
    });
  }

  @Post("grading-schemes")
  async createGradingScheme(
    @Body() body: unknown,
    @Req() request: { principal: AuthPrincipal },
  ) {
    const data = parseBody(gradingSchemeSchema, body);
    const schoolId = request.principal.schoolId!;
    const db = this.tenantContext.client;
    try {
      const scheme = await db.gradingScheme.create({
        data: { schoolId, name: data.name },
      });
      await Promise.all([
        db.gradingComponent.createMany({
          data: data.components.map((component, index) => ({
            schoolId,
            schemeId: scheme.id,
            code: component.code,
            name: component.name,
            maxScore: new Prisma.Decimal(component.maxScore),
            weight: new Prisma.Decimal(component.weight),
            sequence: index + 1,
          })),
        }),
        db.gradeBoundary.createMany({
          data: data.gradeBoundaries.map((boundary, index) => ({
            schoolId,
            schemeId: scheme.id,
            grade: boundary.grade,
            minimumScore: new Prisma.Decimal(boundary.minimumScore),
            sequence: index + 1,
          })),
        }),
      ]);
      await db.auditLog.create({
        data: {
          schoolId,
          actorId: request.principal.sub,
          action: "academic.grading_scheme.created",
          metadata: {
            schemeId: scheme.id,
            componentCount: data.components.length,
            gradeBoundaryCount: data.gradeBoundaries.length,
          },
        },
      });
      return db.gradingScheme.findUniqueOrThrow({
        where: { schoolId_id: { schoolId, id: scheme.id } },
        include: {
          components: { orderBy: { sequence: "asc" } },
          gradeBoundaries: { orderBy: { sequence: "asc" } },
        },
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException({
          code: "GRADING_SCHEME_ALREADY_EXISTS",
          message: "A grading scheme with this name already exists.",
        });
      }
      throw error;
    }
  }
}
