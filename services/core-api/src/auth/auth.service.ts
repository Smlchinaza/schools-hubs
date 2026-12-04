import { Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { Prisma, User } from "@prisma/client";
import argon2 from "argon2";
import { createHash, randomUUID } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import { TenantContextService } from "../tenant/tenant-context.service";

type LoginInput = {
  email: string;
  password: string;
  deviceName?: string;
};

@Injectable()
export class AuthService {
  constructor(
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
  ) {}

  private accessSecret() {
    return process.env.JWT_ACCESS_SECRET ?? "local-development-access-secret";
  }

  private refreshSecret() {
    return process.env.JWT_REFRESH_SECRET ?? "local-development-refresh-secret";
  }

  private tokenHash(token: string) {
    return createHash("sha256").update(token).digest("hex");
  }

  async login(input: LoginInput) {
    return this.tenantContext.runEmailLookup(
      input.email.toLowerCase(),
      async (tx) => {
        const user = await tx.user.findUnique({
          where: { email: input.email.toLowerCase() },
        });
        if (!user || !user.isActive || user.deletedAt) {
          throw new UnauthorizedException("Invalid credentials");
        }

        const passwordValid = await argon2.verify(
          user.passwordHash,
          input.password,
        );
        if (!passwordValid) {
          throw new UnauthorizedException("Invalid credentials");
        }

        await this.tenantContext.setPrincipal(
          tx,
          user.schoolId,
          user.id,
          user.role,
        );
        return this.issueSession(tx, user, input.deviceName);
      },
    );
  }

  async refresh(refreshToken: string, deviceName?: string) {
    let payload;
    try {
      ({ payload } = await jwtVerify(
        refreshToken,
        new TextEncoder().encode(this.refreshSecret()),
        { algorithms: ["HS256"] },
      ));
    } catch {
      throw new UnauthorizedException("Refresh session is invalid or expired");
    }

    const userId = payload.sub;
    const schoolId =
      typeof payload.schoolId === "string" ? payload.schoolId : null;
    const role = typeof payload.role === "string" ? payload.role : "";
    if (!userId || (role !== "PLATFORM_ADMIN" && !schoolId)) {
      throw new UnauthorizedException("Refresh session is invalid");
    }

    return this.tenantContext.runAuthenticated(
      schoolId,
      userId,
      role,
      async (tx) => {
        const session = await tx.refreshTokenSession.findUnique({
          where: { tokenHash: this.tokenHash(refreshToken) },
          include: { user: true },
        });
        if (
          !session ||
          session.userId !== userId ||
          session.schoolId !== schoolId ||
          session.revokedAt ||
          session.expiresAt.getTime() <= Date.now() ||
          !session.user.isActive ||
          session.user.deletedAt
        ) {
          throw new UnauthorizedException(
            "Refresh session is invalid or revoked",
          );
        }

        await tx.refreshTokenSession.update({
          where: { id: session.id },
          data: { revokedAt: new Date() },
        });
        return this.issueSession(
          tx,
          session.user,
          deviceName ?? session.deviceName ?? undefined,
        );
      },
    );
  }

  private async issueSession(
    tx: Prisma.TransactionClient,
    user: User,
    deviceName?: string,
  ) {
    const accessToken = await new SignJWT({
      schoolId: user.schoolId,
      role: user.role,
      email: user.email,
    })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setSubject(user.id)
      .setIssuedAt()
      .setExpirationTime("15m")
      .sign(new TextEncoder().encode(this.accessSecret()));

    const refreshToken = await new SignJWT({
      schoolId: user.schoolId,
      role: user.role,
      email: user.email,
      sid: randomUUID(),
    })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setSubject(user.id)
      .setIssuedAt()
      .setExpirationTime("30d")
      .sign(new TextEncoder().encode(this.refreshSecret()));

    await tx.refreshTokenSession.create({
      data: {
        schoolId: user.schoolId,
        userId: user.id,
        tokenHash: this.tokenHash(refreshToken),
        deviceName,
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    });

    return { accessToken, refreshToken, expiresIn: 900 };
  }
}
