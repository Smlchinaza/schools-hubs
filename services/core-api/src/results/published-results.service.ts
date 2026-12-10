import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import PDFDocument from "pdfkit";
import type { AuthPrincipal } from "../auth/auth.types";
import { TenantContextService } from "../tenant/tenant-context.service";

type ReportComponent = {
  code: string;
  name: string;
  score: number;
  maxScore: number;
};

type ReportSubject = {
  id: string;
  name: string;
  totalScore: number;
  grade: string;
  components: ReportComponent[];
};

export type PublishedStudentReport = {
  school: { name: string; state: string };
  session: { id: string; name: string };
  term: { id: string; name: string };
  class: { name: string; arm: string };
  student: { id: string; name: string; admissionNumber: string };
  subjects: ReportSubject[];
};

@Injectable()
export class PublishedResultsService {
  constructor(
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
  ) {}

  async getStudentReport(
    studentId: string,
    termId: string,
    principal: AuthPrincipal,
  ): Promise<PublishedStudentReport> {
    if (
      principal.role !== "SCHOOL_ADMIN" &&
      principal.role !== "FORM_TEACHER" &&
      principal.role !== "PARENT"
    ) {
      throw new ForbiddenException("Insufficient role");
    }
    const schoolId = principal.schoolId;
    if (!schoolId) {
      throw new ForbiddenException("An authenticated school context is required.");
    }
    const db = this.tenantContext.client;
    const term = await db.academicTerm.findFirst({
      where: {
        id: termId,
        deletedAt: null,
        session: { deletedAt: null },
      },
      select: {
        id: true,
        name: true,
        sessionId: true,
        session: { select: { id: true, name: true } },
      },
    });
    if (!term) {
      throw new NotFoundException({
        code: "ACADEMIC_TERM_NOT_FOUND",
        message: "An active academic term was not found.",
      });
    }
    const enrollment = await db.enrollment.findFirst({
      where: {
        studentId,
        sessionId: term.sessionId,
        deletedAt: null,
        student: { deletedAt: null },
        classArm: {
          deletedAt: null,
          schoolClass: { deletedAt: null },
        },
      },
      select: {
        student: {
          select: { id: true, name: true, admissionNumber: true },
        },
        classArm: {
          select: {
            id: true,
            name: true,
            schoolClass: { select: { name: true } },
          },
        },
      },
    });
    if (!enrollment) {
      throw new NotFoundException({
        code: "STUDENT_ENROLLMENT_NOT_FOUND",
        message: "An active student enrollment for this session was not found.",
      });
    }

    if (principal.role === "PARENT") {
      const parentLink = await db.parentLink.findFirst({
        where: {
          parentUserId: principal.sub,
          studentId,
        },
        select: { id: true },
      });
      if (!parentLink) {
        throw new NotFoundException({
          code: "PARENT_STUDENT_LINK_NOT_FOUND",
          message: "A verified parent/student link was not found.",
        });
      }
    }

    if (principal.role === "FORM_TEACHER") {
      const formTeacherAssignment =
        await db.formTeacherAssignment.findFirst({
          where: {
            teacher: { userId: principal.sub, deletedAt: null },
            classArmId: enrollment.classArm.id,
            sessionId: term.sessionId,
          },
          select: { id: true },
        });
      if (!formTeacherAssignment) {
        throw new NotFoundException({
          code: "PUBLISHED_RESULTS_NOT_FOUND",
          message: "Published results were not found.",
        });
      }
    }

    const [school, entries] = await Promise.all([
      db.school.findUnique({
        where: { id: schoolId },
        select: { name: true, state: true },
      }),
      db.resultEntry.findMany({
        where: {
          studentId,
          batch: {
            is: {
              status: "PUBLISHED",
              teacherAssignment: {
                is: {
                  termId: term.id,
                  classArmId: enrollment.classArm.id,
                  deletedAt: null,
                },
              },
            },
          },
        },
        select: {
          totalScore: true,
          grade: true,
          batch: {
            select: {
              teacherAssignment: {
                select: {
                  subject: { select: { id: true, name: true } },
                },
              },
            },
          },
          scores: {
            include: {
              gradingComponent: {
                select: { code: true, name: true, maxScore: true },
              },
            },
            orderBy: { gradingComponent: { sequence: "asc" } },
          },
        },
        orderBy: {
          batch: {
            teacherAssignment: { subject: { name: "asc" } },
          },
        },
      }),
    ]);
    if (!school) {
      throw new NotFoundException({
        code: "SCHOOL_NOT_FOUND",
        message: "School not found.",
      });
    }
    if (entries.length === 0) {
      throw new NotFoundException({
        code: "PUBLISHED_RESULTS_NOT_FOUND",
        message: "Published results were not found.",
      });
    }

    const subjects = entries.map((entry) => {
      const totalScore = entry.totalScore.toNumber();
      if (!entry.grade) {
        throw new ConflictException({
          code: "PUBLISHED_RESULT_GRADE_MISSING",
          message: "A published result is missing its applied grade.",
        });
      }
      return {
        id: entry.batch.teacherAssignment.subject.id,
        name: entry.batch.teacherAssignment.subject.name,
        totalScore,
        grade: entry.grade,
        components: entry.scores.map((score) => ({
          code: score.gradingComponent.code,
          name: score.gradingComponent.name,
          score: score.score.toNumber(),
          maxScore: score.gradingComponent.maxScore.toNumber(),
        })),
      };
    });

    return {
      school,
      session: term.session,
      term: { id: term.id, name: term.name },
      class: {
        name: enrollment.classArm.schoolClass.name,
        arm: enrollment.classArm.name,
      },
      student: enrollment.student,
      subjects,
    };
  }

  async createReportCardPdf(
    studentId: string,
    termId: string,
    principal: AuthPrincipal,
  ): Promise<Buffer> {
    const report = await this.getStudentReport(studentId, termId, principal);
    return new Promise<Buffer>((resolve, reject) => {
      const document = new PDFDocument({ size: "A4", margin: 48 });
      const chunks: Buffer[] = [];
      document.on("data", (chunk: Uint8Array) =>
        chunks.push(Buffer.from(chunk)),
      );
      document.on("error", reject);
      document.on("end", () => resolve(Buffer.concat(chunks)));

      document.info.Title = "Student Report Card";
      document.info.Author = report.school.name;
      document
        .fontSize(20)
        .text(report.school.name, { align: "center" })
        .fontSize(11)
        .text(report.school.state, { align: "center" })
        .moveDown()
        .fontSize(16)
        .text("Student Report Card", { align: "center" })
        .moveDown();
      document
        .fontSize(11)
        .text(`Student: ${report.student.name}`)
        .text(`Admission number: ${report.student.admissionNumber}`)
        .text(`Class: ${report.class.name} ${report.class.arm}`)
        .text(`Session: ${report.session.name}`)
        .text(`Term: ${report.term.name}`)
        .moveDown();

      let y = document.y;
      const drawHeadings = () => {
        document
          .font("Helvetica-Bold")
          .text("Subject", 48, y, { width: 270 })
          .text("Score", 330, y, { width: 90 })
          .text("Grade", 440, y, { width: 90 });
        y += 22;
        document.font("Helvetica");
      };
      drawHeadings();
      for (const subject of report.subjects) {
        if (y > 740) {
          document.addPage();
          y = 48;
          drawHeadings();
        }
        document
          .fontSize(10)
          .text(subject.name, 48, y, { width: 270 })
          .text(subject.totalScore.toFixed(2), 330, y, { width: 90 })
          .text(subject.grade, 440, y, { width: 90 });
        y += 18;
        for (const component of subject.components) {
          if (y > 740) {
            document.addPage();
            y = 48;
            drawHeadings();
          }
          document
            .fontSize(8)
            .text(
              `${component.name}: ${component.score.toFixed(2)} / ${component.maxScore.toFixed(2)}`,
              64,
              y,
              { width: 370 },
            );
          y += 14;
        }
        y += 6;
      }
      document.end();
    });
  }
}
