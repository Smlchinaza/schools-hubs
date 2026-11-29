import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";

@Injectable()
export class TenantContextService {
  constructor(private readonly prisma: PrismaService) {}

  async run<T>(
    schoolId: string,
    userId: string,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        SELECT set_config('app.current_school_id', ${schoolId}, true),
               set_config('app.current_user_id', ${userId}, true)
      `;
      return work(tx);
    });
  }

  async runPlatformAdmin<T>(
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        SELECT set_config('app.current_school_id', '', true),
               set_config('app.current_user_id', '', true),
               set_config('app.platform_admin', 'true', true)
      `;
      return work(tx);
    });
  }
}
