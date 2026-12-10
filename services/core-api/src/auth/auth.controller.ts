import { Body, Controller, Inject, Optional, Post, UnauthorizedException } from "@nestjs/common";
import { z } from "zod";
import { AuthService } from "./auth.service";
import { ParentOtpService } from "./parent-otp.service";

const loginSchema = z.object({
  email: z.string().email().transform((value) => value.toLowerCase()),
  password: z.string().min(1).max(128),
  deviceName: z.string().max(100).optional(),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(1),
  deviceName: z.string().max(100).optional(),
});

const parentOtpRequestSchema = z.object({
  phone: z.string().regex(/^\+[1-9]\d{7,14}$/),
});

const parentOtpVerifySchema = z.object({
  phone: z.string().regex(/^\+[1-9]\d{7,14}$/),
  code: z.string().regex(/^\d{6}$/),
});

@Controller("api/v1/auth")
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Optional() @Inject(ParentOtpService) private readonly parentOtp?: ParentOtpService,
  ) {}

  @Post("login")
  async login(@Body() body: unknown) {
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) throw new UnauthorizedException("Invalid login payload");
    return this.auth.login(parsed.data);
  }

  @Post("refresh")
  async refresh(@Body() body: unknown) {
    const parsed = refreshSchema.safeParse(body);
    if (!parsed.success) throw new UnauthorizedException("Invalid refresh payload");
    return this.auth.refresh(parsed.data.refreshToken, parsed.data.deviceName);
  }

  @Post("parent/otp/request")
  async requestParentOtp(@Body() body: unknown) {
    const parsed = parentOtpRequestSchema.safeParse(body);
    if (!parsed.success) throw new UnauthorizedException("Invalid OTP request.");
    if (!this.parentOtp) throw new UnauthorizedException("Parent OTP service is unavailable.");
    return this.parentOtp.request(parsed.data.phone);
  }

  @Post("parent/otp/verify")
  async verifyParentOtp(@Body() body: unknown) {
    const parsed = parentOtpVerifySchema.safeParse(body);
    if (!parsed.success) throw new UnauthorizedException("Invalid OTP verification.");
    if (!this.parentOtp) throw new UnauthorizedException("Parent OTP service is unavailable.");
    return this.parentOtp.verify(parsed.data.phone, parsed.data.code);
  }
}
