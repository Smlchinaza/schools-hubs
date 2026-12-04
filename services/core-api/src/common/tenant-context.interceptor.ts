import {
  CallHandler,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  NestInterceptor,
} from "@nestjs/common";
import { defer, from, lastValueFrom, Observable } from "rxjs";
import type { AuthPrincipal } from "../auth/auth.types";
import { TenantContextService } from "../tenant/tenant-context.service";

@Injectable()
export class TenantContextInterceptor implements NestInterceptor {
  constructor(
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
  ) {}

  intercept<T>(context: ExecutionContext, next: CallHandler<T>): Observable<T> {
    const request = context.switchToHttp().getRequest<{
      principal?: AuthPrincipal;
      headers: Record<string, string | string[] | undefined>;
      requestId?: string;
    }>();
    const incomingRequestId = request.headers["x-request-id"];
    request.requestId =
      typeof incomingRequestId === "string"
        ? incomingRequestId
        : crypto.randomUUID();

    const response = context.switchToHttp().getResponse<{ setHeader: (name: string, value: string) => void }>();
    response.setHeader("X-Request-Id", request.requestId);

    const principal = request.principal;
    if (!principal) {
      return next.handle();
    }
    if (principal.role !== "PLATFORM_ADMIN" && !principal.schoolId) {
      throw new ForbiddenException("Authenticated user has no school context");
    }

    return defer(() =>
      from(
        this.tenantContext.runAuthenticated(
          principal.schoolId,
          principal.sub,
          principal.role,
          () => lastValueFrom(next.handle()),
        ),
      ),
    );
  }
}
