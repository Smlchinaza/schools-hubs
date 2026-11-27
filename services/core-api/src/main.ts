import "reflect-metadata";
import { Controller, Get, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";

@Controller("api/v1/health")
class HealthController {
  @Get()
  getHealth() {
    return { status: "ok", service: "core-api" };
  }
}

@Module({ controllers: [HealthController] })
class AppModule {}

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const port = Number(process.env.PORT ?? 3001);
  await app.listen(port);
  console.log(`core-api listening on http://localhost:${port}`);
}

void bootstrap();
