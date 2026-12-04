import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Inject,
  InternalServerErrorException,
  NotFoundException,
  Param,
  Patch,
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
import {
  CsvSyntaxError,
  parseCsv,
  type ParsedCsv,
} from "../people/csv";
import { TenantContextService } from "../tenant/tenant-context.service";
import { scoreEntry } from "./scoring";
import { parseXlsx, XlsxSyntaxError } from "./xlsx";

const manualRequestSchema = z.object({
  teacherAssignmentId: z.uuid(),
  gradingSchemeId: z.uuid(),
  entries: z.array(z.unknown()).min(1).max(5_000),
});

const csvRequestSchema = z.object({
  teacherAssignmentId: z.uuid(),
  gradingSchemeId: z.uuid(),
  csv: z.string().min(1).max(1_000_000),
});

const xlsxRequestSchema = z.object({
  teacherAssignmentId: z.uuid(),
  gradingSchemeId: z.uuid(),
  xlsxBase64: z.string().min(1).max(10_000_000).optional(),
  base64: z.string().min(1).max(10_000_000).optional(),
  xlsx: z.string().min(1).max(10_000_000).optional(),
}).refine(
  (value) => Boolean(value.xlsxBase64 || value.base64 || value.xlsx),
  { message: "Provide xlsxBase64, base64, or xlsx.", path: ["xlsxBase64"] },
);

const manualEntrySchema = z.object({
  admissionNumber: z.string().trim().min(1).max(100),
  scores: z.record(z.string(), z.number()),
});

const correctionSchema = z.object({
  expectedVersion: z.number().int().min(1),
  reason: z.string().trim().min(5).max(500),
  scores: z.record(z.string(), z.number()),
});

function csvScoreValue(value: string): number {
  const trimmed = value.trim();
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(trimmed)) {
    return Number.NaN;
  }
  return Number(trimmed);
}

function chunks<T>(values: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size));
  }
  return result;
}

type RowInput = {
  row: number;
  line?: number;
  values: unknown;
};

type RowError = {
  row: number;
  line?: number;
  field?: string;
  code: string;
  message: string;
};

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

function validationException(error: z.ZodError): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: "VALIDATION_ERROR",
    details: error.flatten(),
  });
}

function rowValidationError(
  row: number,
  line: number | undefined,
  error: z.ZodError,
): RowError {
  const issue = error.issues[0];
  return {
    row,
    line,
    field: issue?.path.join("."),
    code: "INVALID_ROW",
    message: issue?.message ?? "Row validation failed.",
  };
}

@Controller("api/v1/results")
@UseGuards(AuthGuard, RolesGuard)
@Roles("SCHOOL_ADMIN", "SUBJECT_TEACHER")
export class ResultsController {
  constructor(
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
  ) {}

  @Post("entries")
  async enterManualScores(
    @Body() body: unknown,
    @Req() request: { principal: AuthPrincipal },
  ) {
    const parsedRequest = manualRequestSchema.safeParse(body);
    if (!parsedRequest.success) {
      throw validationException(parsedRequest.error);
    }
    const rows: RowInput[] = parsedRequest.data.entries.map((values, index) => ({
      row: index + 1,
      values,
    }));
    return this.submitRows(
      request.principal,
      parsedRequest.data.teacherAssignmentId,
      parsedRequest.data.gradingSchemeId,
      rows,
      "manual",
    );
  }

  @Post("import")
  async importCsvScores(
    @Body() body: unknown,
    @Req() request: { principal: AuthPrincipal },
  ) {
    const parsedRequest = csvRequestSchema.safeParse(body);
    if (!parsedRequest.success) {
      throw validationException(parsedRequest.error);
    }
    const context = await this.loadContext(
      request.principal,
      parsedRequest.data.teacherAssignmentId,
      parsedRequest.data.gradingSchemeId,
    );
    let csv: ParsedCsv;
    try {
      csv = parseCsv(parsedRequest.data.csv);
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

    if (csv.records.length === 0 || csv.records.length > 5_000) {
      throw new UnprocessableEntityException({
        code: "CSV_ROW_LIMIT",
        message: "CSV must contain between 1 and 5,000 score rows.",
      });
    }
    const expectedHeaders = [
      "admission_number",
      ...context.scheme.components.map((component) => component.code.toLowerCase()),
    ];
    const missingHeaders = expectedHeaders.filter(
      (header) => !csv.headers.includes(header),
    );
    const unexpectedHeaders = csv.headers.filter(
      (header) => !expectedHeaders.includes(header),
    );
    if (missingHeaders.length || unexpectedHeaders.length) {
      throw new UnprocessableEntityException({
        code: "INVALID_CSV_HEADERS",
        missingHeaders,
        unexpectedHeaders,
      });
    }

    const indexes = new Map(
      csv.headers.map((header, index) => [header, index]),
    );
    const admissionNumberIndex = indexes.get("admission_number");
    const scoreColumnIndexes = context.scheme.components.map((component) => {
      const index = indexes.get(component.code.toLowerCase());
      if (index === undefined) {
        throw new InternalServerErrorException(
          "A validated assessment component header could not be resolved.",
        );
      }
      return { component, index };
    });
    if (admissionNumberIndex === undefined) {
      throw new InternalServerErrorException(
        "A validated admission-number header could not be resolved.",
      );
    }
    const rows: RowInput[] = csv.records.map((record, index) => {
      const scoreValues = Object.fromEntries(
        scoreColumnIndexes.map(({ component, index: columnIndex }) => {
          const value = record.values[columnIndex];
          return [
            component.code,
            csvScoreValue(value),
          ];
        }),
      );
      return {
        row: index + 1,
        line: record.line,
        values: {
          admissionNumber: record.values[admissionNumberIndex],
          scores: scoreValues,
        },
      };
    });

    return this.submitRows(
      request.principal,
      parsedRequest.data.teacherAssignmentId,
      parsedRequest.data.gradingSchemeId,
      rows,
      "csv",
    );
  }

  @Post("import/xlsx")
  async importXlsxScores(
    @Body() body: unknown,
    @Req() request: { principal: AuthPrincipal },
  ) {
    const parsedRequest = xlsxRequestSchema.safeParse(body);
    if (!parsedRequest.success) {
      throw validationException(parsedRequest.error);
    }
    const context = await this.loadContext(
      request.principal,
      parsedRequest.data.teacherAssignmentId,
      parsedRequest.data.gradingSchemeId,
    );
    const base64 =
      parsedRequest.data.xlsxBase64 ??
      parsedRequest.data.base64 ??
      parsedRequest.data.xlsx;
    if (!base64) {
      throw new UnprocessableEntityException({
        code: "VALIDATION_ERROR",
        message: "An XLSX workbook is required.",
      });
    }
    let workbook;
    try {
      workbook = await parseXlsx(base64);
    } catch (error) {
      if (error instanceof XlsxSyntaxError) {
        throw new UnprocessableEntityException({
          code: "INVALID_XLSX",
          message: error.message,
        });
      }
      throw error;
    }
    if (workbook.records.length === 0 || workbook.records.length > 5_000) {
      throw new UnprocessableEntityException({
        code: "XLSX_ROW_LIMIT",
        message: "XLSX must contain between 1 and 5,000 score rows.",
      });
    }

    const expectedHeaders = [
      "admission_number",
      ...context.scheme.components.map((component) => component.code.toLowerCase()),
    ];
    const missingHeaders = expectedHeaders.filter(
      (header) => !workbook.headers.includes(header),
    );
    const unexpectedHeaders = workbook.headers.filter(
      (header) => !expectedHeaders.includes(header),
    );
    if (missingHeaders.length || unexpectedHeaders.length) {
      throw new UnprocessableEntityException({
        code: "INVALID_XLSX_HEADERS",
        missingHeaders,
        unexpectedHeaders,
      });
    }
    const indexes = new Map(
      workbook.headers.map((header, index) => [header, index]),
    );
    const admissionNumberIndex = indexes.get("admission_number");
    const scoreColumnIndexes = context.scheme.components.map((component) => {
      const index = indexes.get(component.code.toLowerCase());
      if (index === undefined) {
        throw new InternalServerErrorException(
          "A validated XLSX assessment component header could not be resolved.",
        );
      }
      return { component, index };
    });
    if (admissionNumberIndex === undefined) {
      throw new InternalServerErrorException(
        "A validated XLSX admission-number header could not be resolved.",
      );
    }
    const rows: RowInput[] = workbook.records.map((record, index) => ({
      row: index + 1,
      line: record.line,
      values: {
        admissionNumber: record.values[admissionNumberIndex],
        scores: Object.fromEntries(
          scoreColumnIndexes.map(({ component, index: columnIndex }) => [
            component.code,
            csvScoreValue(record.values[columnIndex]),
          ]),
        ),
      },
    }));
    return this.submitRows(
      request.principal,
      parsedRequest.data.teacherAssignmentId,
      parsedRequest.data.gradingSchemeId,
      rows,
      "xlsx",
    );
  }

  @Get("batches/:batchId")
  @Roles("SCHOOL_ADMIN", "SUBJECT_TEACHER", "EXAM_OFFICER", "HOD")
  async getBatch(
    @Param("batchId") batchId: string,
    @Req() request: { principal: AuthPrincipal },
  ) {
    const parsedId = z.uuid().safeParse(batchId);
    if (!parsedId.success) {
      throw new UnprocessableEntityException({
        code: "VALIDATION_ERROR",
        message: "batchId must be a UUID.",
      });
    }
    const batch = await this.tenantContext.client.resultBatch.findFirst({
      where: { id: parsedId.data },
      include: {
        teacherAssignment: {
          include: {
            teacher: { select: { id: true, userId: true, name: true, email: true } },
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
        },
        gradingScheme: {
          include: {
            components: { orderBy: { sequence: "asc" } },
            gradeBoundaries: { orderBy: { sequence: "asc" } },
          },
        },
        entries: {
          include: {
            student: {
              select: { id: true, name: true, admissionNumber: true },
            },
            scores: {
              include: {
                gradingComponent: {
                  select: { id: true, code: true, name: true, maxScore: true },
                },
              },
              orderBy: { gradingComponentId: "asc" },
            },
            versions: {
              select: {
                version: true,
                totalScore: true,
                scores: true,
                reason: true,
                changedBy: true,
                createdAt: true,
              },
              orderBy: { version: "asc" },
            },
          },
          orderBy: { student: { admissionNumber: "asc" } },
        },
      },
    });
    if (!batch) {
      throw new NotFoundException({
        code: "RESULT_BATCH_NOT_FOUND",
        message: "Result batch not found.",
      });
    }
    await this.assertBatchReadAccess(request.principal, batch);
    return batch;
  }

  @Patch("batches/:batchId/entries/:entryId")
  async correctDraftEntry(
    @Param("batchId") batchId: string,
    @Param("entryId") entryId: string,
    @Body() body: unknown,
    @Req() request: { principal: AuthPrincipal },
  ) {
    const parsedBatchId = z.uuid().safeParse(batchId);
    const parsedEntryId = z.uuid().safeParse(entryId);
    if (!parsedBatchId.success || !parsedEntryId.success) {
      throw new UnprocessableEntityException({
        code: "VALIDATION_ERROR",
        message: "batchId and entryId must be UUIDs.",
      });
    }
    const parsedBody = correctionSchema.safeParse(body);
    if (!parsedBody.success) {
      throw validationException(parsedBody.error);
    }

    const db = this.tenantContext.client;
    const batch = await db.resultBatch.findFirst({
      where: { id: parsedBatchId.data },
      select: {
        id: true,
        status: true,
        teacherAssignmentId: true,
        gradingSchemeId: true,
      },
    });
    if (!batch) {
      throw new NotFoundException({
        code: "RESULT_BATCH_NOT_FOUND",
        message: "Result batch not found.",
      });
    }
    if (batch.status !== "DRAFT") {
      throw new ConflictException({
        code: "RESULT_BATCH_NOT_EDITABLE",
        message: "Only draft result batches can be corrected.",
      });
    }
    const schoolId = request.principal.schoolId!;
    const context = await this.loadContext(
      request.principal,
      batch.teacherAssignmentId,
      batch.gradingSchemeId,
    );
    const entry = await db.resultEntry.findFirst({
      where: { id: parsedEntryId.data, batchId: batch.id },
      include: {
        scores: {
          include: { gradingComponent: { select: { code: true } } },
        },
      },
    });
    if (!entry) {
      throw new NotFoundException({
        code: "RESULT_ENTRY_NOT_FOUND",
        message: "Result entry not found.",
      });
    }
    if (entry.version !== parsedBody.data.expectedVersion) {
      throw new ConflictException({
        code: "RESULT_ENTRY_VERSION_CONFLICT",
        message: "The result entry has changed. Reload it before correcting.",
      });
    }

    const scoring = scoreEntry(
      parsedBody.data.scores,
      context.scheme.components,
    );
    if (scoring.error) {
      throw new UnprocessableEntityException({
        code: scoring.error.code,
        field: scoring.error.field,
        message: scoring.error.message,
      });
    }
    const nextVersion = entry.version + 1;
    const updated = await db.resultEntry.updateMany({
      where: {
        id: entry.id,
        batchId: batch.id,
        version: parsedBody.data.expectedVersion,
      },
      data: { version: nextVersion, totalScore: scoring.result.totalScore },
    });
    if (updated.count !== 1) {
      throw new ConflictException({
        code: "RESULT_ENTRY_VERSION_CONFLICT",
        message: "The result entry has changed. Reload it before correcting.",
      });
    }

    await db.resultEntryScore.deleteMany({
      where: { schoolId, entryId: entry.id },
    });
    await db.resultEntryScore.createMany({
      data: scoring.result.components.map((component) => ({
        schoolId,
        entryId: entry.id,
        gradingComponentId: component.gradingComponentId,
        score: component.score,
      })),
    });
    await db.resultEntryVersion.create({
      data: {
        schoolId,
        entryId: entry.id,
        version: nextVersion,
        totalScore: scoring.result.totalScore,
        scores: scoring.result.scoreSnapshot,
        reason: parsedBody.data.reason,
        changedBy: request.principal.sub,
      },
    });
    await db.auditLog.create({
      data: {
        schoolId,
        actorId: request.principal.sub,
        action: "results.entry.corrected",
        metadata: {
          batchId: batch.id,
          entryId: entry.id,
          version: nextVersion,
        },
      },
    });
    return db.resultEntry.findUniqueOrThrow({
      where: { schoolId_id: { schoolId, id: entry.id } },
      include: {
        scores: {
          include: { gradingComponent: { select: { id: true, code: true } } },
        },
        versions: { orderBy: { version: "asc" } },
      },
    });
  }

  private async submitRows(
    principal: AuthPrincipal,
    teacherAssignmentId: string,
    gradingSchemeId: string,
    rows: RowInput[],
    source: "manual" | "csv" | "xlsx",
  ) {
    const schoolId = principal.schoolId!;
    const db = this.tenantContext.client;
    const context = await this.loadContext(
      principal,
      teacherAssignmentId,
      gradingSchemeId,
    );
    const existingBatch = await db.resultBatch.findUnique({
      where: { schoolId_teacherAssignmentId: { schoolId, teacherAssignmentId } },
      select: { id: true, gradingSchemeId: true, status: true },
    });
    if (
      existingBatch &&
      existingBatch.gradingSchemeId !== context.scheme.id
    ) {
      throw new ConflictException({
        code: "RESULT_BATCH_SCHEME_MISMATCH",
        message: "This assignment already has a draft batch using another grading scheme.",
      });
    }
    if (existingBatch && existingBatch.status !== "DRAFT") {
      throw new ConflictException({
        code: "RESULT_BATCH_NOT_EDITABLE",
        message: "This result batch no longer accepts entries.",
      });
    }

    const errors: RowError[] = [];
    const seenAdmissionNumbers = new Set<string>();
    const validScores: Array<{
      row: number;
      line?: number;
      admissionNumber: string;
      scoreComponents: Array<{
        gradingComponentId: string;
        score: Prisma.Decimal;
      }>;
      scoreSnapshot: Record<string, number>;
      totalScore: Prisma.Decimal;
    }> = [];

    for (const row of rows) {
      const parsed = manualEntrySchema.safeParse(row.values);
      if (!parsed.success) {
        errors.push(rowValidationError(row.row, row.line, parsed.error));
        continue;
      }
      if (seenAdmissionNumbers.has(parsed.data.admissionNumber)) {
        errors.push({
          row: row.row,
          line: row.line,
          field: "admissionNumber",
          code: "DUPLICATE_ADMISSION_NUMBER",
          message: "This admission number appears more than once in the submission.",
        });
        continue;
      }
      seenAdmissionNumbers.add(parsed.data.admissionNumber);
      const scored = scoreEntry(parsed.data.scores, context.scheme.components);
      if (scored.error) {
        errors.push({
          row: row.row,
          line: row.line,
          field: scored.error.field,
          code: scored.error.code,
          message: scored.error.message,
        });
        continue;
      }
      validScores.push({
        row: row.row,
        line: row.line,
        admissionNumber: parsed.data.admissionNumber,
        scoreComponents: scored.result.components,
        scoreSnapshot: scored.result.scoreSnapshot,
        totalScore: scored.result.totalScore,
      });
    }

    if (validScores.length === 0) {
      await this.auditSubmission(
        schoolId,
        principal.sub,
        null,
        source,
        0,
        errors.length,
      );
      return {
        batchId: null,
        importedCount: 0,
        rejectedCount: errors.length,
        errors,
      };
    }

    const students = await db.student.findMany({
      where: {
        admissionNumber: {
          in: validScores.map((row) => row.admissionNumber),
        },
        deletedAt: null,
      },
      select: { id: true, admissionNumber: true },
    });
    const studentsByAdmission = new Map(
      students.map((student) => [student.admissionNumber, student]),
    );
    const studentIds = students.map((student) => student.id);
    const [enrollments, existingEntries] = await Promise.all([
      db.enrollment.findMany({
        where: {
          studentId: { in: studentIds },
          classArmId: context.assignment.classArmId,
          sessionId: context.assignment.term.sessionId,
          deletedAt: null,
        },
        select: { studentId: true },
      }),
      db.resultEntry.findMany({
        where: {
          teacherAssignmentId,
          studentId: { in: studentIds },
        },
        select: { studentId: true },
      }),
    ]);
    const enrolledStudentIds = new Set(
      enrollments.map((enrollment) => enrollment.studentId),
    );
    const existingStudentIds = new Set(
      existingEntries.map((entry) => entry.studentId),
    );
    const validRows: Array<(typeof validScores)[number] & { studentId: string }> = [];

    for (const row of validScores) {
      const student = studentsByAdmission.get(row.admissionNumber);
      if (!student) {
        errors.push({
          row: row.row,
          line: row.line,
          field: "admissionNumber",
          code: "STUDENT_NOT_FOUND",
          message: "No active student has this admission number in the school.",
        });
        continue;
      }
      if (!enrolledStudentIds.has(student.id)) {
        errors.push({
          row: row.row,
          line: row.line,
          field: "admissionNumber",
          code: "STUDENT_NOT_ENROLLED",
          message: "The student is not enrolled in this class arm for the assigned term.",
        });
        continue;
      }
      if (existingStudentIds.has(student.id)) {
        errors.push({
          row: row.row,
          line: row.line,
          field: "admissionNumber",
          code: "RESULT_ALREADY_EXISTS",
          message: "A result entry already exists for this student and assignment.",
        });
        continue;
      }
      validRows.push({ ...row, studentId: student.id });
    }

    if (validRows.length === 0) {
      await this.auditSubmission(
        schoolId,
        principal.sub,
        existingBatch?.id ?? null,
        source,
        0,
        errors.length,
      );
      return {
        batchId: existingBatch?.id ?? null,
        importedCount: 0,
        rejectedCount: errors.length,
        errors,
      };
    }

    let batchId: string | null = existingBatch?.id ?? null;
    try {
      if (!batchId) {
        const batch = await db.resultBatch.create({
          data: {
            schoolId,
            teacherAssignmentId,
            gradingSchemeId: context.scheme.id,
            uploaderId: principal.sub,
          },
          select: { id: true },
        });
        batchId = batch.id;
      }
      const activeBatchId = batchId;
      if (!activeBatchId) {
        throw new InternalServerErrorException(
          "A result batch could not be resolved.",
        );
      }
      await db.resultEntry.createMany({
        data: validRows.map((row) => ({
          schoolId,
          batchId: activeBatchId,
          teacherAssignmentId,
          studentId: row.studentId,
          totalScore: row.totalScore,
          version: 1,
        })),
      });

      const entries = await db.resultEntry.findMany({
        where: {
          batchId: activeBatchId,
          teacherAssignmentId,
          studentId: { in: validRows.map((row) => row.studentId) },
        },
        select: { id: true, studentId: true },
      });
      const entryIds = new Map(
        entries.map((entry) => [entry.studentId, entry.id]),
      );
      const scoreRows = validRows.flatMap((row) => {
        const entryId = entryIds.get(row.studentId);
        if (!entryId) {
          throw new InternalServerErrorException(
            "A created result entry could not be resolved.",
          );
        }
        return row.scoreComponents.map((component) => ({
          schoolId,
          entryId,
          gradingComponentId: component.gradingComponentId,
          score: component.score,
        }));
      });
      for (const scoreChunk of chunks(scoreRows, 10_000)) {
        await db.resultEntryScore.createMany({ data: scoreChunk });
      }
      await db.resultEntryVersion.createMany({
        data: validRows.map((row) => {
          const entryId = entryIds.get(row.studentId);
          if (!entryId) {
            throw new InternalServerErrorException(
              "A created result entry could not be resolved for versioning.",
            );
          }
          return {
            schoolId,
            entryId,
            version: 1,
            totalScore: row.totalScore,
            scores: row.scoreSnapshot,
            changedBy: principal.sub,
          };
        }),
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException({
          code: "RESULT_SUBMISSION_CONFLICT",
          message: "A result entry was created concurrently; reload the batch and retry.",
        });
      }
      throw error;
    }

    if (!batchId) {
      throw new InternalServerErrorException(
        "A result batch could not be resolved after submission.",
      );
    }
    await this.auditSubmission(
      schoolId,
      principal.sub,
      batchId ?? null,
      source,
      validRows.length,
      errors.length,
    );
    return {
      batchId,
      importedCount: validRows.length,
      rejectedCount: errors.length,
      errors,
    };
  }

  private async loadContext(
    principal: AuthPrincipal,
    teacherAssignmentId: string,
    gradingSchemeId: string,
  ) {
    const db = this.tenantContext.client;
    const assignment = await db.teacherAssignment.findFirst({
      where: { id: teacherAssignmentId, deletedAt: null },
      include: {
        teacher: { select: { userId: true, deletedAt: true } },
        subject: { select: { deletedAt: true } },
        classArm: { select: { deletedAt: true } },
        term: {
          select: {
            id: true,
            sessionId: true,
            deletedAt: true,
            session: { select: { deletedAt: true } },
          },
        },
      },
    });
    if (
      !assignment ||
      assignment.teacher.deletedAt ||
      assignment.subject.deletedAt ||
      assignment.classArm.deletedAt ||
      assignment.term.deletedAt ||
      assignment.term.session.deletedAt
    ) {
      throw new NotFoundException({
        code: "TEACHER_ASSIGNMENT_NOT_FOUND",
        message: "An active teacher assignment was not found.",
      });
    }
    this.assertAssignmentAccess(principal, assignment.teacher);

    const scheme = await db.gradingScheme.findFirst({
      where: { id: gradingSchemeId, deletedAt: null },
      include: {
        components: { orderBy: { sequence: "asc" } },
      },
    });
    if (!scheme || scheme.components.length === 0) {
      throw new NotFoundException({
        code: "GRADING_SCHEME_NOT_FOUND",
        message: "An active grading scheme was not found.",
      });
    }
    return { assignment, scheme };
  }

  private assertAssignmentAccess(
    principal: AuthPrincipal,
    teacher: { userId: string | null },
  ) {
    if (
      principal.role === "SUBJECT_TEACHER" &&
      teacher.userId !== principal.sub
    ) {
      throw new NotFoundException({
        code: "TEACHER_ASSIGNMENT_NOT_FOUND",
        message: "An active teacher assignment was not found.",
      });
    }
    if (
      principal.role !== "SUBJECT_TEACHER" &&
      principal.role !== "SCHOOL_ADMIN"
    ) {
      throw new ForbiddenException("Insufficient role");
    }
  }

  private async assertBatchReadAccess(
    principal: AuthPrincipal,
    batch: {
      teacherAssignment: {
        teacher: { userId: string | null };
        subjectId: string;
        classArmId: string;
        termId: string;
      };
    },
  ) {
    if (principal.role === "SCHOOL_ADMIN" || principal.role === "SUBJECT_TEACHER") {
      this.assertAssignmentAccess(principal, batch.teacherAssignment.teacher);
      return;
    }
    if (principal.role === "EXAM_OFFICER" || principal.role === "HOD") {
      const scope = await this.tenantContext.client.vettingAssignment.findFirst({
        where: {
          userId: principal.sub,
          subjectId: batch.teacherAssignment.subjectId,
          classArmId: batch.teacherAssignment.classArmId,
          termId: batch.teacherAssignment.termId,
        },
        select: { id: true },
      });
      if (!scope) {
        throw new ForbiddenException(
          "This officer is not assigned to vet the batch's subject, class, and term.",
        );
      }
      return;
    }
    throw new ForbiddenException("Insufficient role");
  }

  private async auditSubmission(
    schoolId: string,
    actorId: string,
    batchId: string | null,
    source: "manual" | "csv" | "xlsx",
    importedCount: number,
    rejectedCount: number,
  ) {
    await this.tenantContext.client.auditLog.create({
      data: {
        schoolId,
        actorId,
        action:
          source === "manual"
            ? "results.entries.entered"
            : "results.entries.imported",
        metadata: { batchId, importedCount, rejectedCount, source },
      },
    });
  }
}
