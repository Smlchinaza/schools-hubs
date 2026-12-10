import { Body, Controller, Inject, Param, Post, Req, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { AuthGuard } from "../auth/auth.guard";
import { Roles } from "../auth/roles.decorator";
import { RolesGuard } from "../auth/roles.guard";
import type { AuthPrincipal } from "../auth/auth.types";
import { OcrReviewService } from "./ocr-review.service";

const submitSchema = z.object({
  confidence: z.number().min(0).max(1),
  extracted: z.unknown(),
});

const reviewSchema = z.object({
  decision: z.enum(["APPROVE", "REJECT"]),
  notes: z.string().max(2000).optional(),
});

@Controller("api/v1/results")
@UseGuards(AuthGuard, RolesGuard)
export class OcrReviewController {
  constructor(@Inject(OcrReviewService) private readonly ocr: OcrReviewService) {}

  @Post("batches/:batchId/ocr")
  @Roles("SCHOOL_ADMIN", "EXAM_OFFICER", "HOD")
  submit(
    @Param("batchId") batchId: string,
    @Body() body: unknown,
    @Req() request: { principal: AuthPrincipal },
  ) {
    const parsed = submitSchema.parse(body);
    return this.ocr.submit(batchId, parsed.confidence, parsed.extracted, request.principal);
  }

  @Post("batches/:batchId/ocr/review")
  @Roles("SCHOOL_ADMIN", "EXAM_OFFICER", "HOD")
  review(
    @Param("batchId") batchId: string,
    @Body() body: unknown,
    @Req() request: { principal: AuthPrincipal },
  ) {
    const parsed = reviewSchema.parse(body);
    return this.ocr.review(batchId, parsed.decision, parsed.notes, request.principal);
  }
}
