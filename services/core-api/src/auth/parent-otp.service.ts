import { Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { createHash, randomInt } from "node:crypto";
import { SignJWT } from "jose";
import { TenantContextService } from "../tenant/tenant-context.service";
import { TermiiSmsProvider, type SmsProvider } from "../notifications/sms.provider";

@Injectable()
export class ParentOtpService {
  constructor(
    @Inject(TenantContextService) private readonly tenantContext: TenantContextService,
  ) {}

  private readonly sms: SmsProvider = new TermiiSmsProvider();

  private codeHash(phone: string, code: string): string {
    return createHash("sha256").update(`${phone}:${code}`).digest("hex");
  }

  async request(phoneInput: string): Promise<{ expiresIn: number }> {
    const phone = phoneInput.trim();
    if (!/^\+[1-9]\d{7,14}$/.test(phone)) {
      throw new UnauthorizedException("A valid E.164 phone number is required.");
    }
    const code = String(randomInt(100000, 1000000));
    const expiresAt = new Date(Date.now() + 5 * 60_000);
    let challengeCreated = false;
    await this.tenantContext.runPlatformAdmin(async (tx) => {
      const parent = await tx.user.findFirst({
        where: { phone, role: "PARENT", isActive: true, deletedAt: null },
        select: { schoolId: true },
      });
      if (!parent?.schoolId) throw new UnauthorizedException("Phone number is not registered.");
      await tx.otpChallenge.create({
        data: {
          schoolId: parent.schoolId,
          phone,
          codeHash: this.codeHash(phone, code),
          purpose: "PARENT_LOGIN",
          expiresAt,
        },
      });
      challengeCreated = true;
      if (this.sms.isEnabled) {
        await this.sms.send(phone, `Your Schools Hubs OTP is ${code}. It expires in 5 minutes.`);
      }
    });
    return { expiresIn: challengeCreated ? 300 : 0 };
  }

  async verify(phoneInput: string, codeInput: string): Promise<{ accessToken: string; expiresIn: number }> {
    const phone = phoneInput.trim();
    const code = codeInput.trim();
    if (!/^\d{6}$/.test(code)) throw new UnauthorizedException("Invalid OTP.");
    return this.tenantContext.runPlatformAdmin(async (tx) => {
      const parent = await tx.user.findFirst({
        where: { phone, role: "PARENT", isActive: true, deletedAt: null },
        select: { id: true, schoolId: true, role: true, email: true },
      });
      if (!parent?.schoolId) throw new UnauthorizedException("Invalid OTP.");
      const challenge = await tx.otpChallenge.findFirst({
        where: {
          schoolId: parent.schoolId,
          phone,
          purpose: "PARENT_LOGIN",
          consumedAt: null,
          expiresAt: { gt: new Date() },
        },
        orderBy: { createdAt: "desc" },
      });
      if (!challenge || challenge.attempts >= 5 || challenge.codeHash !== this.codeHash(phone, code)) {
        if (challenge) {
          await tx.otpChallenge.update({
            where: { id: challenge.id },
            data: { attempts: { increment: 1 } },
          });
        }
        throw new UnauthorizedException("Invalid OTP.");
      }
      await tx.otpChallenge.update({
        where: { id: challenge.id },
        data: { consumedAt: new Date(), attempts: { increment: 1 } },
      });
      const accessToken = await new SignJWT({
        schoolId: parent.schoolId,
        role: "PARENT",
        email: parent.email,
      })
        .setProtectedHeader({ alg: "HS256", typ: "JWT" })
        .setSubject(parent.id)
        .setIssuedAt()
        .setExpirationTime("15m")
        .sign(new TextEncoder().encode(process.env.JWT_ACCESS_SECRET ?? "local-development-access-secret"));
      return { accessToken, expiresIn: 900 };
    });
  }
}
