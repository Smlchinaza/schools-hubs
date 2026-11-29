import "dotenv/config";
import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { CallHandler, ExecutionContext } from "@nestjs/common";
import { PrismaService } from "../src/prisma/prisma.service";
import { TenantContextInterceptor } from "../src/common/tenant-context.interceptor";
import { TenantContextService } from "../src/tenant/tenant-context.service";
import type { AuthPrincipal } from "../src/auth/auth.types";
import { defer, from, lastValueFrom } from "rxjs";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) {
  throw new Error(
    "Set TEST_DATABASE_URL to a local non-production PostgreSQL database before running integration tests.",
  );
}
process.env.DATABASE_URL = testDatabaseUrl;

const SCHOOL_A_ID = "10000000-0000-4000-8000-000000000001";
const SCHOOL_B_ID = "10000000-0000-4000-8000-000000000002";
const SCHOOL_A_ADMIN_ID = "20000000-0000-4000-8000-000000000002";
const SCHOOL_B_ADMIN_ID = "20000000-0000-4000-8000-000000000003";

const prisma = new PrismaService();
const tenantContext = new TenantContextService(prisma);
const interceptor = new TenantContextInterceptor(tenantContext);

function createRequestContext(principal?: AuthPrincipal): ExecutionContext {
  const request = { headers: {}, principal };
  const response = { setHeader: () => undefined };
  return {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  } as unknown as ExecutionContext;
}

async function listUsersAs(principal: AuthPrincipal) {
  const next: CallHandler = {
    handle: () =>
      defer(() =>
        from(
          tenantContext.client.user.findMany({
            select: { id: true, email: true, schoolId: true },
            orderBy: { email: "asc" },
          }),
        ),
      ),
  };
  return lastValueFrom(interceptor.intercept(createRequestContext(principal), next));
}

before(async () => {
  await prisma.$connect();
  const [role] = await prisma.$queryRaw<
    Array<{ is_superuser: boolean; bypasses_rls: boolean }>
  >`
    SELECT role.rolsuper AS is_superuser, role.rolbypassrls AS bypasses_rls
    FROM pg_roles AS role
    WHERE role.rolname = current_user
  `;
  assert.ok(role, "Could not identify the database role used by DATABASE_URL");
  assert.equal(
    role.is_superuser || role.bypasses_rls,
    false,
    "Tenant-isolation tests require a non-superuser database role that does not bypass RLS",
  );
});

after(async () => {
  await prisma.$disconnect();
});

test("authenticated requests see only their own school's users", async () => {
  const schoolAUsers = await listUsersAs({
    sub: SCHOOL_A_ADMIN_ID,
    schoolId: SCHOOL_A_ID,
    role: "SCHOOL_ADMIN",
    email: "admin@greenfield.local",
  });
  assert.deepEqual(
    schoolAUsers.map((user) => user.email),
    ["admin@greenfield.local"],
  );
  assert.ok(schoolAUsers.every((user) => user.schoolId === SCHOOL_A_ID));

  const schoolBUsers = await listUsersAs({
    sub: SCHOOL_B_ADMIN_ID,
    schoolId: SCHOOL_B_ID,
    role: "SCHOOL_ADMIN",
    email: "admin@bluecrest.local",
  });
  assert.deepEqual(
    schoolBUsers.map((user) => user.email),
    ["admin@bluecrest.local"],
  );
  assert.ok(schoolBUsers.every((user) => user.schoolId === SCHOOL_B_ID));
});
