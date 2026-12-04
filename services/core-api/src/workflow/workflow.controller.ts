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
import { z } from "zod";
import { AuthGuard } from "../auth/auth.guard";
import { Roles } from "../auth/roles.decorator";
import { RolesGuard } from "../auth/roles.guard";
import type { AuthPrincipal } from "../auth/auth.types";
import { TenantContextService } from "../tenant/tenant-context.service";
import { gradeForScore } from "../results/grading";
import {
  getResultBatchTransition,
  type ResultBatchAction,
  type ResultBatchTransition,
} from "./result-batch-transitions";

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
        message: "A reason is required when rejecting a result batch.",
      });
    }
  });

function parseBatchId(value: string): string {
  const parsed = z.uuid().safeParse(value);
  if (!parsed.success) {
    throw new UnprocessableEntityException({
      code: "VALIDATION_ERROR",
      message: "batchId must be a UUID.",
    });
  }
  return parsed.data;
}

@Controller("api/v1/workflow")
@UseGuards(AuthGuard, RolesGuard)
export class WorkflowController {
  constructor(
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
  ) {}

  @Post("batches/:batchId/submit")
  @Roles("SCHOOL_ADMIN", "SUBJECT_TEACHER")
  async submitForVetting(
    @Param("batchId") batchId: string,
    @Req() request: { principal: AuthPrincipal },
  ) {
    const id = parseBatchId(batchId);
    const batch = await this.tenantContext.client.resultBatch.findFirst({
      where: { id },
      select: {
        id: true,
        status: true,
        uploaderId: true,
        teacherAssignment: {
          select: { teacher: { select: { userId: true } } },
        },
      },
    });
    if (
      !batch ||
      (request.principal.role === "SUBJECT_TEACHER" &&
        (batch.uploaderId !== request.principal.sub ||
          batch.teacherAssignment.teacher.userId !== request.principal.sub))
    ) {
      throw new NotFoundException({
        code: "RESULT_BATCH_NOT_FOUND",
        message: "Result batch not found.",
      });
    }
    return this.transition(batch.id, batch.status, "SUBMIT", request.principal);
  }

  @Get("vetting/queue")
  @Roles("EXAM_OFFICER", "HOD")
  async getVettingQueue(@Req() request: { principal: AuthPrincipal }) {
    const db = this.tenantContext.client;
    let where: Record<string, unknown> = { status: "PENDING_VETTING" };
    if (typeof db.vettingAssignment?.findMany === "function") {
      const scopes = await db.vettingAssignment.findMany({
        where: { userId: request.principal.sub },
        select: { subjectId: true, classArmId: true, termId: true },
      });
      if (scopes.length === 0) {
        return [];
      }
      where = {
        status: "PENDING_VETTING",
        OR: scopes.map((scope) => ({
          teacherAssignment: {
            subjectId: scope.subjectId,
            classArmId: scope.classArmId,
            termId: scope.termId,
          },
        })),
      };
    }
    return db.resultBatch.findMany({
      where,
      include: {
        teacherAssignment: {
          include: {
            teacher: { select: { name: true } },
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
        _count: { select: { entries: true } },
      },
      orderBy: { createdAt: "asc" },
    });
  }

  @Post("batches/:batchId/vet")
  @Roles("EXAM_OFFICER", "HOD")
  async vetBatch(
    @Param("batchId") batchId: string,
    @Body() body: unknown,
    @Req() request: { principal: AuthPrincipal },
  ) {
    const id = parseBatchId(batchId);
    const parsed = decisionSchema.safeParse(body);
    if (!parsed.success) {
      throw new UnprocessableEntityException({
        code: "VALIDATION_ERROR",
        details: parsed.error.flatten(),
      });
    }
    const batch = await this.tenantContext.client.resultBatch.findFirst({
      where: { id },
      select: {
        id: true,
        status: true,
        uploaderId: true,
        teacherAssignment: {
          select: { subjectId: true, classArmId: true, termId: true },
        },
      },
    });
    if (!batch) {
      throw new NotFoundException({
        code: "RESULT_BATCH_NOT_FOUND",
        message: "Result batch not found.",
      });
    }
    this.assertNotUploader(batch.uploaderId, request.principal);
    await this.assertGate1Scope(batch, request.principal);
    return this.transition(
      batch.id,
      batch.status,
      parsed.data.decision === "APPROVE" ? "VET_APPROVE" : "VET_REJECT",
      request.principal,
      parsed.data.reason,
    );
  }

  @Get("approvals/queue")
  @Roles("SCHOOL_ADMIN")
  getApprovalQueue() {
    return this.tenantContext.client.resultBatch.findMany({
      where: { status: "PENDING_APPROVAL" },
      include: {
        teacherAssignment: {
          include: {
            teacher: { select: { name: true } },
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
        _count: { select: { entries: true } },
      },
      orderBy: { createdAt: "asc" },
    });
  }

  @Get("publishing/queue")
  @Roles("SCHOOL_ADMIN")
  getPublishingQueue() {
    return this.tenantContext.client.resultBatch.findMany({
      where: { status: "APPROVED" },
      include: {
        teacherAssignment: {
          include: {
            teacher: { select: { name: true } },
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
        _count: { select: { entries: true } },
      },
      orderBy: { createdAt: "asc" },
    });
  }

  @Post("batches/:batchId/approve")
  @Roles("SCHOOL_ADMIN")
  async decideApproval(
    @Param("batchId") batchId: string,
    @Body() body: unknown,
    @Req() request: { principal: AuthPrincipal },
  ) {
    const id = parseBatchId(batchId);
    const parsed = decisionSchema.safeParse(body);
    if (!parsed.success) {
      throw new UnprocessableEntityException({
        code: "VALIDATION_ERROR",
        details: parsed.error.flatten(),
      });
    }
    const batch = await this.tenantContext.client.resultBatch.findFirst({
      where: { id },
      select: { id: true, status: true, uploaderId: true },
    });
    if (!batch) {
      throw new NotFoundException({
        code: "RESULT_BATCH_NOT_FOUND",
        message: "Result batch not found.",
      });
    }
    this.assertNotUploader(batch.uploaderId, request.principal);
    return this.transition(
      batch.id,
      batch.status,
      parsed.data.decision === "APPROVE" ? "APPROVE" : "REJECT",
      request.principal,
      parsed.data.reason,
    );
  }

  @Post("batches/:batchId/publish")
  @Roles("SCHOOL_ADMIN")
  async publishBatch(
    @Param("batchId") batchId: string,
    @Req() request: { principal: AuthPrincipal },
  ) {
    const id = parseBatchId(batchId);
    const db = this.tenantContext.client;
    const batch = await db.resultBatch.findFirst({
      where: { id },
      select: {
        id: true,
        status: true,
        gradingScheme: {
          select: {
            id: true,
            gradeBoundaries: {
              select: { grade: true, minimumScore: true },
              orderBy: { minimumScore: "asc" },
            },
          },
        },
        entries: {
          select: { id: true, totalScore: true, grade: true },
        },
      },
    });
    if (!batch) {
      throw new NotFoundException({
        code: "RESULT_BATCH_NOT_FOUND",
        message: "Result batch not found.",
      });
    }
    if (batch.status !== "APPROVED") {
      return this.transition(batch.id, batch.status, "PUBLISH", request.principal);
    }
    if (batch.entries.length === 0) {
      throw new ConflictException({
        code: "RESULT_BATCH_EMPTY",
        message: "A result batch must contain entries before it can be published.",
      });
    }
    const grades = batch.entries.map((entry) => {
      if (entry.grade !== null) {
        throw new ConflictException({
          code: "RESULT_GRADE_ALREADY_APPLIED",
          message: "A grade has already been applied to this result entry.",
        });
      }
      const grade = gradeForScore(
        entry.totalScore.toNumber(),
        batch.gradingScheme.gradeBoundaries,
      );
      if (!grade) {
        throw new ConflictException({
          code: "GRADE_BOUNDARIES_UNAVAILABLE",
          message: "The grading scheme has no applicable grade boundary.",
          schemeId: batch.gradingScheme.id,
        });
      }
      return { entryId: entry.id, grade };
    });
    return this.transition(
      batch.id,
      batch.status,
      "PUBLISH",
      request.principal,
      undefined,
      async () => {
        for (const { entryId, grade } of grades) {
          const updated = await db.resultEntry.updateMany({
            where: { id: entryId, batchId: batch.id, grade: null },
            data: { grade },
          });
          if (updated.count !== 1) {
            throw new ConflictException({
              code: "RESULT_BATCH_TRANSITION_CONFLICT",
              message: "The result batch changed. Reload it and retry.",
            });
          }
        }
      },
    );
  }

  private assertNotUploader(uploaderId: string, principal: AuthPrincipal) {
    if (uploaderId === principal.sub) {
      throw new ForbiddenException(
        "A user cannot approve a result batch they uploaded.",
      );
    }
  }

  private async assertGate1Scope(
    batch: {
      teacherAssignment: {
        subjectId: string;
        classArmId: string;
        termId: string;
      };
    },
    principal: AuthPrincipal,
  ) {
    const db = this.tenantContext.client as typeof this.tenantContext.client & {
      vettingAssignment?: {
        findFirst: (args: unknown) => Promise<unknown>;
      };
    };
    if (typeof db.vettingAssignment?.findFirst !== "function") {
      return;
    }
    const scope = await db.vettingAssignment.findFirst({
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
  }

  private async transition(
    batchId: string,
    currentStatus: Parameters<typeof getResultBatchTransition>[0],
    action: ResultBatchAction,
    principal: AuthPrincipal,
    reason?: string,
    afterStatusUpdate?: () => Promise<void>,
  ) {
    const transition = getResultBatchTransition(currentStatus, action);
    if (!transition) {
      throw new ConflictException({
        code: "INVALID_RESULT_BATCH_TRANSITION",
        message: `Cannot ${action.toLowerCase()} a result batch in ${currentStatus} status.`,
      });
    }
    const schoolId = principal.schoolId;
    if (!schoolId) {
      throw new ForbiddenException("An authenticated school context is required.");
    }
    await this.persistTransition(
      batchId,
      schoolId,
      principal.sub,
      transition,
      reason,
      afterStatusUpdate,
    );
    return {
      batchId,
      status: transition.toStatus,
      decision: transition.decision,
    };
  }

  private async persistTransition(
    batchId: string,
    schoolId: string,
    actorId: string,
    transition: ResultBatchTransition,
    reason?: string,
    afterStatusUpdate?: () => Promise<void>,
  ) {
    const db = this.tenantContext.client;
    const updated = await db.resultBatch.updateMany({
      where: { id: batchId, status: transition.fromStatus },
      data: { status: transition.toStatus },
    });
    if (updated.count !== 1) {
      throw new ConflictException({
        code: "RESULT_BATCH_TRANSITION_CONFLICT",
        message: "The result batch changed. Reload it and retry.",
      });
    }
    if (afterStatusUpdate) {
      await afterStatusUpdate();
    }

    await db.approvalRecord.create({
      data: {
        schoolId,
        batchId,
        stage: transition.stage,
        decision: transition.decision,
        reason,
        actorId,
      },
    });
    await db.auditLog.create({
      data: {
        schoolId,
        actorId,
        action: `results.batch.${transition.stage.toLowerCase()}.${transition.decision.toLowerCase()}`,
        metadata: {
          batchId,
          fromStatus: transition.fromStatus,
          toStatus: transition.toStatus,
        },
      },
    });
    await db.outboxEvent.create({
      data: {
        schoolId,
        aggregateType: "ResultBatch",
        aggregateId: batchId,
        eventType: transition.eventType,
        payload: {
          batchId,
          actorId,
          fromStatus: transition.fromStatus,
          toStatus: transition.toStatus,
          reason: reason ?? null,
        },
      },
    });
  }
}
