import "dotenv/config";
import "reflect-metadata";
import { Controller, Get, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { APP_INTERCEPTOR } from "@nestjs/core";
import { AuthGuard } from "./auth/auth.guard";
import { AuthController } from "./auth/auth.controller";
import { AuthService } from "./auth/auth.service";
import { RolesGuard } from "./auth/roles.guard";
import { TenantContextInterceptor } from "./common/tenant-context.interceptor";
import { PrismaService } from "./prisma/prisma.service";
import { SchoolController } from "./tenant/school.controller";
import { TenantContextService } from "./tenant/tenant-context.service";

@Controller("api/v1/health")
class HealthController {
  @Get()
  getHealth() {
    return { status: "ok", service: "core-api" };
  }
}

@Module({
  controllers: [HealthController, AuthController, SchoolController],
  providers: [
    PrismaService,
    TenantContextService,
    AuthService,
    AuthGuard,
    RolesGuard,
    { provide: APP_INTERCEPTOR, useClass: TenantContextInterceptor },
  ],
})
class AppModule {}

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const port = Number(process.env.PORT ?? 3001);
  await app.listen(port);
  console.log(`core-api listening on http://localhost:${port}`);
}

void bootstrap();
