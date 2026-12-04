import { Body, Controller, Inject, Post, UnauthorizedException } from "@nestjs/common";
import { z } from "zod";
import { AuthService } from "./auth.service";

const loginSchema = z.object({
  email: z.string().email().transform((value) => value.toLowerCase()),
  password: z.string().min(1).max(128),
  deviceName: z.string().max(100).optional(),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(1),
  deviceName: z.string().max(100).optional(),
});

@Controller("api/v1/auth")
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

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
}
