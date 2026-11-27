import "reflect-metadata";
import { Controller, Get, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";

@Controller("api/v1/health")
class HealthController {
  @Get()
  getHealth() {
    return { status: "ok", service: "ingestion-service" };
  }
}

@Module({ controllers: [HealthController] })
class AppModule {}

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const port = Number(process.env.PORT ?? 3002);
  await app.listen(port);
  console.log(`ingestion-service listening on http://localhost:${port}`);
}

void bootstrap();
