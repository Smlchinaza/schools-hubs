import assert from "node:assert/strict";
import test from "node:test";
import { CallHandler, ExecutionContext } from "@nestjs/common";
import { lastValueFrom, of } from "rxjs";
import { TenantContextInterceptor } from "../src/common/tenant-context.interceptor";
import { TenantContextService } from "../src/tenant/tenant-context.service";

test("authenticated requests run the handler inside their tenant transaction", async () => {
  const principal = {
    sub: "20000000-0000-4000-8000-000000000002",
    schoolId: "10000000-0000-4000-8000-000000000001",
    role: "SCHOOL_ADMIN",
    email: "admin@greenfield.local",
  };
  let contextValues: unknown[] = [];
  let requestIdHeader = "";
  const tenantContext = {
    runAuthenticated: async (
      schoolId: string | null,
      userId: string,
      role: string,
      work: () => Promise<unknown>,
    ) => {
      contextValues = [schoolId, userId, role];
      return work();
    },
  } as TenantContextService;
  const interceptor = new TenantContextInterceptor(tenantContext);
  const context = {
    switchToHttp: () => ({
      getRequest: () => ({ principal, headers: {} }),
      getResponse: () => ({
        setHeader: (_name: string, value: string) => {
          requestIdHeader = value;
        },
      }),
    }),
  } as unknown as ExecutionContext;
  const next: CallHandler = { handle: () => of("handler response") };

  const result = await lastValueFrom(interceptor.intercept(context, next));

  assert.equal(result, "handler response");
  assert.deepEqual(contextValues, [
    principal.schoolId,
    principal.sub,
    principal.role,
  ]);
  assert.ok(requestIdHeader.length > 0);
});

test("unauthenticated requests are not assigned a tenant context", async () => {
  let runAuthenticatedCalled = false;
  const tenantContext = {
    runAuthenticated: async () => {
      runAuthenticatedCalled = true;
      return "unexpected";
    },
  } as unknown as TenantContextService;
  const interceptor = new TenantContextInterceptor(tenantContext);
  const context = {
    switchToHttp: () => ({
      getRequest: () => ({ headers: {} }),
      getResponse: () => ({ setHeader: () => undefined }),
    }),
  } as unknown as ExecutionContext;
  const next: CallHandler = { handle: () => of("public response") };

  const result = await lastValueFrom(interceptor.intercept(context, next));

  assert.equal(result, "public response");
  assert.equal(runAuthenticatedCalled, false);
});
