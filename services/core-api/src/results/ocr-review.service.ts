import { Inject, Injectable, ConflictException, NotFoundException } from "@nestjs/common";
import type { AuthPrincipal } from "../auth/auth.types";
import { TenantContextService } from "../tenant/tenant-context.service";

@Injectable()
export class OcrReviewService {
  constructor(@Inject(TenantContextService) private readonly tenantContext: TenantContextService) {}

  async submit(batchId: string, confidence: number, extracted: unknown, principal: AuthPrincipal) {
    if (confidence < 0 || confidence > 1) throw new ConflictException("Confidence must be between 0 and 1.");
    if (!principal.schoolId) throw new ConflictException("Authenticated school context is required.");
    return this.tenantContext.run(principal.schoolId, principal.sub, (tx) =>
      tx.ocrExtraction.upsert({
        where: { schoolId_batchId: { schoolId: principal.schoolId!, batchId } },
        update: { confidence: confidence.toFixed(4), extracted: extracted as object, status: "PENDING_REVIEW" },
        create: {
          schoolId: principal.schoolId!,
          batchId,
          confidence: confidence.toFixed(4),
          extracted: extracted as object,
        },
      }),
    );
  }

  async review(batchId: string, decision: "APPROVE" | "REJECT", notes: string | undefined, principal: AuthPrincipal) {
    if (!principal.schoolId) throw new ConflictException("Authenticated school context is required.");
    return this.tenantContext.run(principal.schoolId, principal.sub, async (tx) => {
      const extraction = await tx.ocrExtraction.findUnique({
        where: { schoolId_batchId: { schoolId: principal.schoolId!, batchId } },
      });
      if (!extraction) throw new NotFoundException("OCR extraction was not found.");
      return tx.ocrExtraction.update({
        where: { id: extraction.id },
        data: {
          status: decision === "APPROVE" ? "APPROVED" : "REJECTED",
          reviewNotes: notes,
          reviewedBy: principal.sub,
          reviewedAt: new Date(),
        },
      });
    });
  }
}
