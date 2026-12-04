import {
  Body,
  ConflictException,
  Controller,
  InternalServerErrorException,
  Inject,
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
import { CsvSyntaxError, parseCsv, type ParsedCsv } from "./csv";

const csvBodySchema = z.object({
  csv: z.string().min(1).max(1_000_000),
});

const studentRowSchema = z.object({
  admission_number: z.string().trim().min(1).max(100),
  name: z.string().trim().min(2).max(200),
  session: z.string().trim().min(1).max(20),
  class: z.string().trim().min(1).max(50),
  arm: z.string().trim().min(1).max(50),
});

const teacherRowSchema = z.object({
  name: z.string().trim().min(2).max(200),
  email: z.string().trim().email().transform((value) => value.toLowerCase()),
  phone: z.preprocess(
    (value) => (typeof value === "string" && value.trim() ? value.trim() : undefined),
    z.string().max(30).optional(),
  ),
});

type ImportError = {
  line: number;
  field?: string;
  code: string;
  message: string;
};

function readCsv(body: unknown, requiredHeaders: string[]) {
  const parsedBody = csvBodySchema.safeParse(body);
  if (!parsedBody.success) {
    throw new UnprocessableEntityException({
      code: "VALIDATION_ERROR",
      details: parsedBody.error.flatten(),
    });
  }

  let csv: ParsedCsv;
  try {
    csv = parseCsv(parsedBody.data.csv);
  } catch (error) {
    if (error instanceof CsvSyntaxError) {
      throw new UnprocessableEntityException({
        code: "INVALID_CSV",
        message: error.message,
        line: error.line,
      });
    }
    throw error;
  }

  const missingHeaders = requiredHeaders.filter(
    (header) => !csv.headers.includes(header),
  );
  if (missingHeaders.length > 0) {
    throw new UnprocessableEntityException({
      code: "INVALID_CSV_HEADERS",
      missingHeaders,
    });
  }
  if (csv.records.length > 5_000) {
    throw new UnprocessableEntityException({
      code: "CSV_ROW_LIMIT_EXCEEDED",
      message: "A CSV import may contain at most 5,000 data rows.",
    });
  }

  const headerIndexes = new Map(
    csv.headers.map((header, index) => [header, index]),
  );
  return csv.records.map((record) => ({
    line: record.line,
    values: Object.fromEntries(
      csv.headers.map((header) => [
        header,
        record.values[headerIndexes.get(header)!],
      ]),
    ),
  }));
}

function rowValidationError(
  line: number,
  error: z.ZodError,
): ImportError {
  const issue = error.issues[0];
  return {
    line,
    field: issue?.path.join("."),
    code: "INVALID_ROW",
    message: issue?.message ?? "Row validation failed.",
  };
}

function lookupKey(value: string): string {
  return value.trim().toLowerCase();
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

@Controller("api/v1/imports")
@UseGuards(AuthGuard, RolesGuard)
@Roles("SCHOOL_ADMIN")
export class ImportsController {
  constructor(
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
  ) {}

  @Post("students")
  async importStudents(
    @Body() body: unknown,
    @Req() request: { principal: AuthPrincipal },
  ) {
    const records = readCsv(body, [
      "admission_number",
      "name",
      "session",
      "class",
      "arm",
    ]);
    const schoolId = request.principal.schoolId!;
    const db = this.tenantContext.client;
    const [sessions, classes, existingStudents] = await Promise.all([
      db.academicSession.findMany({
        where: { deletedAt: null },
        select: { id: true, name: true },
      }),
      db.schoolClass.findMany({
        where: { deletedAt: null },
        include: {
          arms: {
            where: { deletedAt: null },
            select: { id: true, name: true },
          },
        },
      }),
      db.student.findMany({
        where: {
          admissionNumber: {
            in: records.map((record) => record.values.admission_number),
          },
        },
        select: { admissionNumber: true },
      }),
    ]);
    const sessionsByName = new Map(
      sessions.map((session) => [lookupKey(session.name), session]),
    );
    const armsByName = new Map(
      classes.flatMap((schoolClass) =>
        schoolClass.arms.map((arm) => [
          `${lookupKey(schoolClass.name)}\u0000${lookupKey(arm.name)}`,
          arm,
        ]),
      ),
    );
    const existingAdmissionNumbers = new Set(
      existingStudents.map((student) => student.admissionNumber),
    );
    const seenAdmissionNumbers = new Set<string>();
    const errors: ImportError[] = [];
    const validRows: Array<{
      line: number;
      admissionNumber: string;
      name: string;
      sessionId: string;
      classArmId: string;
    }> = [];

    for (const record of records) {
      const parsed = studentRowSchema.safeParse(record.values);
      if (!parsed.success) {
        errors.push(rowValidationError(record.line, parsed.error));
        continue;
      }

      const { admission_number, name, session, class: className, arm } = parsed.data;
      if (
        existingAdmissionNumbers.has(admission_number) ||
        seenAdmissionNumbers.has(admission_number)
      ) {
        errors.push({
          line: record.line,
          field: "admission_number",
          code: "DUPLICATE_ADMISSION_NUMBER",
          message: "This admission number already exists or is duplicated in the CSV.",
        });
        continue;
      }

      const academicSession = sessionsByName.get(lookupKey(session));
      if (!academicSession) {
        errors.push({
          line: record.line,
          field: "session",
          code: "SESSION_NOT_FOUND",
          message: "The academic session does not exist in this school.",
        });
        continue;
      }
      const classArm = armsByName.get(
        `${lookupKey(className)}\u0000${lookupKey(arm)}`,
      );
      if (!classArm) {
        errors.push({
          line: record.line,
          field: "class",
          code: "CLASS_ARM_NOT_FOUND",
          message: "The class and arm do not exist in this school.",
        });
        continue;
      }

      seenAdmissionNumbers.add(admission_number);
      validRows.push({
        line: record.line,
        admissionNumber: admission_number,
        name,
        sessionId: academicSession.id,
        classArmId: classArm.id,
      });
    }

    try {
      await db.student.createMany({
        data: validRows.map((row) => ({
          schoolId,
          admissionNumber: row.admissionNumber,
          name: row.name,
        })),
      });
      const importedStudents = await db.student.findMany({
        where: {
          admissionNumber: { in: validRows.map((row) => row.admissionNumber) },
        },
        select: { id: true, admissionNumber: true },
      });
      const studentIds = new Map(
        importedStudents.map((student) => [student.admissionNumber, student.id]),
      );
      const enrollments = validRows.map((row) => {
        const studentId = studentIds.get(row.admissionNumber);
        if (!studentId) {
          throw new InternalServerErrorException(
            "A created student could not be resolved for enrollment.",
          );
        }
        return {
          schoolId,
          studentId,
          classArmId: row.classArmId,
          sessionId: row.sessionId,
        };
      });
      await db.enrollment.createMany({
        data: enrollments,
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException({
          code: "IMPORT_CONFLICT",
          message: "A student or enrollment in this import conflicts with existing data.",
        });
      }
      throw error;
    }
    await db.auditLog.create({
      data: {
        schoolId,
        actorId: request.principal.sub,
        action: "people.students.imported",
        metadata: { importedCount: validRows.length, rejectedCount: errors.length },
      },
    });

    return {
      importedCount: validRows.length,
      rejectedCount: errors.length,
      errors,
    };
  }

  @Post("teachers")
  async importTeachers(
    @Body() body: unknown,
    @Req() request: { principal: AuthPrincipal },
  ) {
    const records = readCsv(body, ["name", "email"]);
    const schoolId = request.principal.schoolId!;
    const db = this.tenantContext.client;
    const existingTeachers = await db.teacher.findMany({
      where: {
        email: {
          in: records.map((record) => record.values.email.toLowerCase()),
          mode: "insensitive",
        },
      },
      select: { email: true },
    });
    const existingEmails = new Set(
      existingTeachers.map((teacher) => teacher.email.toLowerCase()),
    );
    const seenEmails = new Set<string>();
    const errors: ImportError[] = [];
    const validRows: Array<{
      name: string;
      email: string;
      phone?: string;
    }> = [];

    for (const record of records) {
      const parsed = teacherRowSchema.safeParse(record.values);
      if (!parsed.success) {
        errors.push(rowValidationError(record.line, parsed.error));
        continue;
      }
      if (
        existingEmails.has(parsed.data.email) ||
        seenEmails.has(parsed.data.email)
      ) {
        errors.push({
          line: record.line,
          field: "email",
          code: "DUPLICATE_TEACHER_EMAIL",
          message: "This email already exists or is duplicated in the CSV.",
        });
        continue;
      }
      seenEmails.add(parsed.data.email);
      validRows.push(parsed.data);
    }

    try {
      await db.teacher.createMany({
        data: validRows.map((row) => ({ schoolId, ...row })),
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException({
          code: "IMPORT_CONFLICT",
          message: "A teacher email in this import conflicts with existing data.",
        });
      }
      throw error;
    }
    await db.auditLog.create({
      data: {
        schoolId,
        actorId: request.principal.sub,
        action: "people.teachers.imported",
        metadata: { importedCount: validRows.length, rejectedCount: errors.length },
      },
    });

    return {
      importedCount: validRows.length,
      rejectedCount: errors.length,
      errors,
    };
  }
}
