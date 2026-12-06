import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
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
import { gradeForScore } from "./grading";
import { scoreEntry } from "./scoring";

const requestSchema = z.object({
  expectedVersion: z.number().int().min(1),
  reason: z.string().trim().min(5).max(500),
  scores: z.record(z.string(), z.number()),
});

const decisionSchema = z
  .object({
    decision: z.enum(["APPROVE", "REJECT"]),
    reason: z.string().trim().min(5).max(500).optional(),
  })
  .superRefine((value, context) => {
    if (value.decision === "REJECT" && !value.reason) {
      context.addIssue({
        code: "custom",
        path: ["reason"],
        message: "A reason is required when rejecting a result correction.",
      });
    }
  });

function parseUuid(value: string, field: string): string {
  const parsed = z.uuid().safeParse(value);
  if (!parsed.success) {
    throw new UnprocessableEntityException({
      code: "VALIDATION_ERROR",
      message: `${field} must be a UUID.`,
    });
  }
  return parsed.data;
}

function validationException(error: z.ZodError): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: "VALIDATION_ERROR",
    details: error.flatten(),
  });
}

@Controller("api/v1/results")
@UseGuards(AuthGuard, RolesGuard)
@Roles("SCHOOL_ADMIN")
export class ResultCorrectionsController {
  constructor(
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
  ) {}

  @Get("assignments/:teacherAssignmentId/published-entries")
  async getPublishedEntries(
    @Param("teacherAssignmentId") teacherAssignmentId: string,
  ) {
    const assignmentId = parseUuid(teacherAssignmentId, "teacherAssignmentId");
    return this.tenantContext.client.resultEntry.findMany({
      where: {
        batch: {
          is: {
            status: "PUBLISHED",
            teacherAssignmentId: assignmentId,
          },
        },
      },
      select: {
        id: true,
        version: true,
        totalScore: true,
        grade: true,
        student: {
          select: { id: true, name: true, admissionNumber: true },
        },
        scores: {
          include: {
            gradingComponent: {
              select: { id: true, code: true, name: true, maxScore: true },
            },
          },
          orderBy: { gradingComponent: { sequence: "asc" } },
        },
      },
      orderBy: { student: { admissionNumber: "asc" } },
    });
  }

  @Get("corrections/queue")
  getCorrectionQueue() {
    return this.tenantContext.client.resultVersion.findMany({
      where: { status: { in: ["PENDING_REVIEW", "PENDING_APPROVAL"] } },
      include: {
        requester: { select: { id: true, name: true } },
        reviewer: { select: { id: true, name: true } },
        entry: {
          select: {
            id: true,
            version: true,
            totalScore: true,
            grade: true,
            student: {
              select: { id: true, name: true, admissionNumber: true },
            },
            batch: {
              select: {
                teacherAssignment: {
                  select: {
                    subject: { select: { name: true } },
                    classArm: {
                      select: {
                        name: true,
                        schoolClass: { select: { name: true } },
                      },
                    },
                    term: {
                      select: {
                        name: true,
                        session: { select: { name: true } },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      orderBy: { createdAt: "asc" },
    });
  }

  @Post("entries/:entryId/corrections")
  async requestCorrection(
    @Param("entryId") entryId: string,
    @Body() body: unknown,
    @Req() request: { principal: AuthPrincipal },
  ) {
    const id = parseUuid(entryId, "entryId");
    const parsedBody = requestSchema.safeParse(body);
    if (!parsedBody.success) {
      throw validationException(parsedBody.error);
    }
    const { schoolId } = request.principal;
    if (!schoolId) {
      throw new ForbiddenException("An authenticated school context is required.");
    }

    const db = this.tenantContext.client;
    const entry = await db.resultEntry.findFirst({
      where: { id },
      include: {
        batch: {
          include: {
            gradingScheme: {
              include: { components: true, gradeBoundaries: true },
            },
          },
        },
      },
    });
    if (!entry || entry.batch.status !== "PUBLISHED") {
      throw new NotFoundException({
        code: "PUBLISHED_RESULT_NOT_FOUND",
        message: "A published result entry was not found.",
      });
    }
    if (entry.version !== parsedBody.data.expectedVersion) {
      throw this.staleVersionException();
    }

    const scoring = scoreEntry(
      parsedBody.data.scores,
      entry.batch.gradingScheme.components,
    );
    if (scoring.error) {
      throw new UnprocessableEntityException({
        code: scoring.error.code,
        field: scoring.error.field,
        message: scoring.error.message,
      });
    }
    const grade = gradeForScore(
      scoring.result.totalScore.toNumber(),
      entry.batch.gradingScheme.gradeBoundaries,
    );
    if (!grade) {
      throw new ConflictException({
        code: "RESULT_GRADE_UNAVAILABLE",
        message: "The corrected score does not match a configured grade.",
      });
    }
    const scoreSnapshot: Prisma.InputJsonObject = Object.fromEntries(
      scoring.result.components.map((component) => {
        const definition = entry.batch.gradingScheme.components.find(
          (item) => item.id === component.gradingComponentId,
        );
        if (!definition) {
          throw new ConflictException({
            code: "RESULT_COMPONENT_NOT_FOUND",
            message: "A grading component could not be resolved.",
          });
        }
        return [
          definition.code,
          {
            gradingComponentId: component.gradingComponentId,
            score: component.score.toNumber(),
          },
        ];
      }),
    );
    const correction = await db.resultVersion.create({
      data: {
        schoolId,
        entryId: entry.id,
        expectedVersion: entry.version,
        totalScore: scoring.result.totalScore,
        grade,
        scoreSnapshot,
        reason: parsedBody.data.reason,
        requesterId: request.principal.sub,
      },
    });
    await this.recordTransition(
      correction.id,
      entry.id,
      schoolId,
      request.principal.sub,
      "requested",
      "PENDING_REVIEW",
      { expectedVersion: entry.version, reason: parsedBody.data.reason },
    );
    return correction;
  }

  @Post("corrections/:correctionId/review")
  async reviewCorrection(
    @Param("correctionId") correctionId: string,
    @Body() body: unknown,
    @Req() request: { principal: AuthPrincipal },
  ) {
    return this.decideCorrection(
      parseUuid(correctionId, "correctionId"),
      body,
      request.principal,
      "review",
    );
  }

  @Post("corrections/:correctionId/approve")
  async approveCorrection(
    @Param("correctionId") correctionId: string,
    @Body() body: unknown,
    @Req() request: { principal: AuthPrincipal },
  ) {
    return this.decideCorrection(
      parseUuid(correctionId, "correctionId"),
      body,
      request.principal,
      "approval",
    );
  }

  private async decideCorrection(
    correctionId: string,
    body: unknown,
    principal: AuthPrincipal,
    stage: "review" | "approval",
  ) {
    const parsedBody = decisionSchema.safeParse(body);
    if (!parsedBody.success) {
      throw validationException(parsedBody.error);
    }
    const schoolId = principal.schoolId;
    if (!schoolId) {
      throw new ForbiddenException("An authenticated school context is required.");
    }
    const db = this.tenantContext.client;
    const correction = await db.resultVersion.findFirst({
      where: { id: correctionId },
      include: {
        entry: {
          include: {
            batch: {
              include: {
                gradingScheme: { include: { components: true } },
              },
            },
          },
        },
      },
    });
    if (!correction) {
      throw new NotFoundException({
        code: "RESULT_CORRECTION_NOT_FOUND",
        message: "Result correction not found.",
      });
    }

    if (
      correction.requesterId === principal.sub ||
      (stage === "approval" && correction.reviewerId === principal.sub)
    ) {
      throw new ForbiddenException(
        "A correction requester and first-stage reviewer cannot approve it.",
      );
    }
    const expectedStatus =
      stage === "review" ? "PENDING_REVIEW" : "PENDING_APPROVAL";
    if (correction.status !== expectedStatus) {
      throw new ConflictException({
        code: "INVALID_RESULT_CORRECTION_TRANSITION",
        message: `A correction in ${correction.status} status cannot enter ${stage}.`,
      });
    }

    const approved = parsedBody.data.decision === "APPROVE";
    const nextStatus =
      stage === "review"
        ? approved
          ? "PENDING_APPROVAL"
          : "REJECTED"
        : approved
          ? "APPROVED"
          : "REJECTED";
    if (stage === "approval" && approved) {
      const applied = await this.applyCorrection(
        correction,
        principal.sub,
        schoolId,
      );
      if (!applied) {
        const markedStale = await db.resultVersion.updateMany({
          where: { id: correction.id, status: expectedStatus },
          data: {
            status: "STALE",
            approverId: principal.sub,
            approvalReason: parsedBody.data.reason,
          },
        });
        if (markedStale.count !== 1) {
          throw new ConflictException({
            code: "RESULT_CORRECTION_TRANSITION_CONFLICT",
            message: "The correction changed. Reload the queue and retry.",
          });
        }
        await this.recordTransition(
          correction.id,
          correction.entryId,
          schoolId,
          principal.sub,
          "stale",
          "STALE",
          { expectedVersion: correction.expectedVersion },
        );
        return { correctionId: correction.id, status: "STALE" };
      }
    }

    const changed = await db.resultVersion.updateMany({
      where: { id: correction.id, status: expectedStatus },
      data: {
        status: nextStatus,
        ...(stage === "review"
          ? {
              reviewerId: principal.sub,
              reviewReason: parsedBody.data.reason,
            }
          : {
              approverId: principal.sub,
              approvalReason: parsedBody.data.reason,
            }),
      },
    });
    if (changed.count !== 1) {
      throw new ConflictException({
        code: "RESULT_CORRECTION_TRANSITION_CONFLICT",
        message: "The correction changed. Reload the queue and retry.",
      });
    }
    await this.recordTransition(
      correction.id,
      correction.entryId,
      schoolId,
      principal.sub,
      stage === "review"
        ? approved
          ? "review_approved"
          : "review_rejected"
        : approved
          ? "approved"
          : "rejected",
      nextStatus,
      { reason: parsedBody.data.reason ?? null },
    );
    return { correctionId: correction.id, status: nextStatus };
  }

  private async applyCorrection(
    correction: {
      id: string;
      entryId: string;
      expectedVersion: number;
      totalScore: Prisma.Decimal;
      grade: string;
      reason: string;
      scoreSnapshot: Prisma.JsonValue;
      entry: {
        batch: {
          gradingScheme: {
            components: Array<{ id: string; code: string }>;
          };
        };
      };
    },
    approverId: string,
    schoolId: string,
  ): Promise<boolean> {
    const snapshotSchema = z.record(
      z.string(),
      z.object({
        gradingComponentId: z.uuid(),
        score: z.number().finite(),
      }),
    );
    const parsedSnapshot = snapshotSchema.safeParse(correction.scoreSnapshot);
    if (!parsedSnapshot.success) {
      throw new ConflictException({
        code: "INVALID_RESULT_CORRECTION_SNAPSHOT",
        message: "The correction score snapshot is invalid.",
      });
    }
    const scoreData = Object.entries(parsedSnapshot.data).map(([code, value]) => {
      const component = correction.entry.batch.gradingScheme.components.find(
        (item) =>
          item.id === value.gradingComponentId && item.code === code,
      );
      if (!component) {
        throw new ConflictException({
          code: "RESULT_COMPONENT_NOT_FOUND",
          message: "A correction grading component could not be resolved.",
        });
      }
      return {
        schoolId,
        entryId: correction.entryId,
        gradingComponentId: component.id,
        score: value.score,
      };
    });

    const db = this.tenantContext.client;
    const updated = await db.resultEntry.updateMany({
      where: {
        id: correction.entryId,
        version: correction.expectedVersion,
        batch: { is: { status: "PUBLISHED" } },
      },
      data: {
        version: correction.expectedVersion + 1,
        totalScore: correction.totalScore,
        grade: correction.grade,
      },
    });
    if (updated.count !== 1) {
      return false;
    }
    await db.resultEntryScore.deleteMany({
      where: { schoolId, entryId: correction.entryId },
    });
    await db.resultEntryScore.createMany({ data: scoreData });
    await db.resultEntryVersion.create({
      data: {
        schoolId,
        entryId: correction.entryId,
        version: correction.expectedVersion + 1,
        totalScore: correction.totalScore,
        scores: Object.fromEntries(
          Object.entries(parsedSnapshot.data).map(([code, value]) => [
            code,
            value.score,
          ]),
        ),
        reason: correction.reason,
        changedBy: approverId,
      },
    });
    return true;
  }

  private async recordTransition(
    correctionId: string,
    entryId: string,
    schoolId: string,
    actorId: string,
    transition: string,
    status: string,
    metadata: Record<string, unknown>,
  ) {
    const db = this.tenantContext.client;
    await db.auditLog.create({
      data: {
        schoolId,
        actorId,
        action: `results.correction.${transition}`,
        metadata: { correctionId, entryId, status, ...metadata },
      },
    });
    await db.outboxEvent.create({
      data: {
        schoolId,
        aggregateType: "ResultVersion",
        aggregateId: correctionId,
        eventType: `result.correction.${transition}`,
        payload: { correctionId, entryId, actorId, status, ...metadata },
      },
    });
  }

  private staleVersionException() {
    return new ConflictException({
      code: "RESULT_ENTRY_VERSION_CONFLICT",
      message: "The published result has changed. Reload it before correcting.",
    });
  }
}
