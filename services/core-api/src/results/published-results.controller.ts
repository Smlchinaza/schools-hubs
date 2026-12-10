import {
  Controller,
  Get,
  Inject,
  Param,
  Query,
  Req,
  Res,
  UnprocessableEntityException,
  UseGuards,
} from "@nestjs/common";
import { z } from "zod";
import { AuthGuard } from "../auth/auth.guard";
import { Roles } from "../auth/roles.decorator";
import { RolesGuard } from "../auth/roles.guard";
import type { AuthPrincipal } from "../auth/auth.types";
import { PublishedResultsService } from "./published-results.service";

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

@Controller("api/v1/results")
@UseGuards(AuthGuard, RolesGuard)
export class PublishedResultsController {
  constructor(
    @Inject(PublishedResultsService)
    private readonly publishedResults: PublishedResultsService,
  ) {}

  @Get("students/:studentId/published")
  @Roles("SCHOOL_ADMIN", "FORM_TEACHER", "PARENT")
  getPublishedResults(
    @Param("studentId") studentId: string,
    @Query("termId") termId: string,
    @Req() request: { principal: AuthPrincipal },
  ) {
    return this.publishedResults.getStudentReport(
      parseUuid(studentId, "studentId"),
      parseUuid(termId, "termId"),
      request.principal,
    );
  }

  @Get("students/:studentId/report-card")
  @Roles("SCHOOL_ADMIN", "FORM_TEACHER", "PARENT")
  async getReportCard(
    @Param("studentId") studentId: string,
    @Query("termId") termId: string,
    @Req() request: { principal: AuthPrincipal },
    @Res({ passthrough: true })
    response: { setHeader(name: string, value: string): void },
  ) {
    const parsedStudentId = parseUuid(studentId, "studentId");
    const pdf = await this.publishedResults.createReportCardPdf(
      parsedStudentId,
      parseUuid(termId, "termId"),
      request.principal,
    );
    response.setHeader("Content-Type", "application/pdf");
    response.setHeader(
      "Content-Disposition",
      `attachment; filename="report-card-${parsedStudentId}.pdf"`,
    );
    return pdf;
  }
}
