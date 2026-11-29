import { Injectable, UnauthorizedException } from "@nestjs/common";
import argon2 from "argon2";
import { createHash, randomUUID } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { PrismaService } from "../prisma/prisma.service";

type LoginInput = {
  email: string;
  password: string;
  deviceName?: string;
};

@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService) {}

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
    const user = await this.prisma.user.findUnique({
      where: { email: input.email.toLowerCase() },
    });
    if (!user || !user.isActive || user.deletedAt) {
      throw new UnauthorizedException("Invalid credentials");
    }

    const passwordValid = await argon2.verify(user.passwordHash, input.password);
    if (!passwordValid) {
      throw new UnauthorizedException("Invalid credentials");
    }

    return this.issueSession(user.id, user.schoolId, user.role, user.email, input.deviceName);
  }

  async refresh(refreshToken: string, deviceName?: string) {
    const tokenHash = this.tokenHash(refreshToken);
    const session = await this.prisma.refreshTokenSession.findUnique({
      where: { tokenHash },
      include: { user: true },
    });
    if (
      !session ||
      session.revokedAt ||
      session.expiresAt.getTime() <= Date.now() ||
      !session.user.isActive ||
      session.user.deletedAt
    ) {
      throw new UnauthorizedException("Refresh session is invalid or revoked");
    }

    await this.prisma.refreshTokenSession.update({
      where: { id: session.id },
      data: { revokedAt: new Date() },
    });

    return this.issueSession(
      session.user.id,
      session.user.schoolId,
      session.user.role,
      session.user.email,
      deviceName ?? session.deviceName ?? undefined,
    );
  }

  private async issueSession(
    userId: string,
    schoolId: string | null,
    role: string,
    email: string,
    deviceName?: string,
  ) {
    const accessToken = await new SignJWT({
      schoolId,
      role,
      email,
    })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setSubject(userId)
      .setIssuedAt()
      .setExpirationTime("15m")
      .sign(new TextEncoder().encode(this.accessSecret()));

    const refreshToken = await new SignJWT({
      schoolId,
      role,
      email,
      sid: randomUUID(),
    })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setSubject(userId)
      .setIssuedAt()
      .setExpirationTime("30d")
      .sign(new TextEncoder().encode(this.refreshSecret()));

    const { payload } = await jwtVerify(
      refreshToken,
      new TextEncoder().encode(this.refreshSecret()),
      { algorithms: ["HS256"] },
    );
    const expiresAt =
      typeof payload.exp === "number"
        ? new Date(payload.exp * 1000)
        : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

    await this.prisma.refreshTokenSession.create({
      data: {
        schoolId,
        userId,
        tokenHash: this.tokenHash(refreshToken),
        deviceName,
        expiresAt,
      },
    });

    return { accessToken, refreshToken, expiresIn: 900 };
  }
}
