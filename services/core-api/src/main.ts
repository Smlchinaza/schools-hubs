import "dotenv/config";
import "reflect-metadata";
import { Controller, Get, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { APP_INTERCEPTOR } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AuthGuard } from "./auth/auth.guard";
import { AuthController } from "./auth/auth.controller";
import { AuthService } from "./auth/auth.service";
import { RolesGuard } from "./auth/roles.guard";
import { TenantContextInterceptor } from "./common/tenant-context.interceptor";
import { AcademicController } from "./academic/academic.controller";
import { ImportsController } from "./people/imports.controller";
import { PeopleController } from "./people/people.controller";
import { PrismaService } from "./prisma/prisma.service";
import { PublishedResultsController } from "./results/published-results.controller";
import { PublishedResultsService } from "./results/published-results.service";
import { ResultCorrectionsController } from "./results/result-corrections.controller";
import { ResultsController } from "./results/results.controller";
import { OutboxDispatcherService } from "./outbox/outbox-dispatcher.service";
import { OutboxPublisher } from "./outbox/outbox.publisher";
import { SchoolController } from "./tenant/school.controller";
import { TenantContextService } from "./tenant/tenant-context.service";
import { WorkflowController } from "./workflow/workflow.controller";

@Controller("api/v1/health")
class HealthController {
  @Get()
  getHealth() {
    return { status: "ok", service: "core-api" };
  }
}

@Module({
  controllers: [
    HealthController,
    AuthController,
    SchoolController,
    AcademicController,
    ImportsController,
    PeopleController,
    ResultsController,
    PublishedResultsController,
    ResultCorrectionsController,
    WorkflowController,
  ],
  providers: [
    PrismaService,
    TenantContextService,
    AuthService,
    AuthGuard,
    RolesGuard,
    PublishedResultsService,
    OutboxPublisher,
    OutboxDispatcherService,
    { provide: APP_INTERCEPTOR, useClass: TenantContextInterceptor },
  ],
})
class AppModule {}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
  });
  app.enableShutdownHooks();
  app.useBodyParser("json", { limit: "2mb" });
  const port = Number(process.env.PORT ?? 3001);
  await app.listen(port);
  console.log(`core-api listening on http://localhost:${port}`);
}

void bootstrap();
