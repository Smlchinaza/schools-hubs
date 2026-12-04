import { Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { AsyncLocalStorage } from "node:async_hooks";
import { PrismaService } from "../prisma/prisma.service";

@Injectable()
export class TenantContextService {
  private readonly transactionStorage =
    new AsyncLocalStorage<Prisma.TransactionClient>();

  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  get client(): Prisma.TransactionClient {
    const tx = this.transactionStorage.getStore();
    if (!tx) {
      throw new UnauthorizedException(
        "Database access requires an authenticated tenant context",
      );
    }
    return tx;
  }

  async run<T>(
    schoolId: string,
    userId: string,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        SELECT set_config('app.current_school_id', ${schoolId}, true),
               set_config('app.current_user_id', ${userId}, true),
               set_config('app.platform_admin', '', true),
               set_config('app.auth_email', '', true)
      `;
      return this.transactionStorage.run(tx, () => work(tx));
    }, { maxWait: 10_000, timeout: 30_000 });
  }

  async runPlatformAdmin<T>(
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        SELECT set_config('app.current_school_id', '', true),
               set_config('app.current_user_id', '', true),
               set_config('app.platform_admin', 'true', true),
               set_config('app.auth_email', '', true)
      `;
      return this.transactionStorage.run(tx, () => work(tx));
    }, { maxWait: 10_000, timeout: 30_000 });
  }

  async runEmailLookup<T>(
    email: string,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        SELECT set_config('app.current_school_id', '', true),
               set_config('app.current_user_id', '', true),
               set_config('app.platform_admin', '', true),
               set_config('app.auth_email', ${email}, true)
      `;
      return this.transactionStorage.run(tx, () => work(tx));
    }, { maxWait: 10_000, timeout: 30_000 });
  }

  async setPrincipal(
    tx: Prisma.TransactionClient,
    schoolId: string | null,
    userId: string,
    role: string,
  ): Promise<void> {
    if (role === "PLATFORM_ADMIN" && schoolId === null) {
      await tx.$executeRaw`
        SELECT set_config('app.current_school_id', '', true),
               set_config('app.current_user_id', ${userId}, true),
               set_config('app.platform_admin', 'true', true),
               set_config('app.auth_email', '', true)
      `;
      return;
    }

    if (!schoolId) {
      throw new UnauthorizedException("Authenticated user has no school context");
    }

    await tx.$executeRaw`
      SELECT set_config('app.current_school_id', ${schoolId}, true),
             set_config('app.current_user_id', ${userId}, true),
             set_config('app.platform_admin', '', true),
             set_config('app.auth_email', '', true)
    `;
  }

  async runAuthenticated<T>(
    schoolId: string | null,
    userId: string,
    role: string,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    if (role === "PLATFORM_ADMIN" && schoolId === null) {
      return this.runPlatformAdmin(work);
    }
    if (!schoolId) {
      throw new UnauthorizedException("Authenticated user has no school context");
    }
    return this.run(schoolId, userId, work);
  }
}
