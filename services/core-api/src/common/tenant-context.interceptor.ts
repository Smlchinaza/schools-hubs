import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from "@nestjs/common";
import { Observable } from "rxjs";
import type { AuthPrincipal } from "../auth/auth.types";

@Injectable()
export class TenantContextInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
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
    return next.handle();
  }
}
