import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { jwtVerify } from "jose";
import type { AuthPrincipal } from "./auth.types";

@Injectable()
export class AuthGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string | string[] | undefined>;
      principal?: AuthPrincipal;
    }>();
    const authorization = request.headers.authorization;
    if (typeof authorization !== "string" || !authorization.startsWith("Bearer ")) {
      throw new UnauthorizedException("Missing bearer token");
    }

    const secret = process.env.JWT_ACCESS_SECRET ?? "local-development-access-secret";
    try {
      const { payload } = await jwtVerify(
        authorization.slice("Bearer ".length),
        new TextEncoder().encode(secret),
        { algorithms: ["HS256"] },
      );
      request.principal = {
        sub: String(payload.sub),
        schoolId: typeof payload.schoolId === "string" ? payload.schoolId : null,
        role: String(payload.role),
        email: String(payload.email),
      };
      return true;
    } catch {
      throw new UnauthorizedException("Invalid or expired access token");
    }
  }
}
