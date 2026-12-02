import assert from "node:assert/strict";
import test from "node:test";
import { NotFoundException } from "@nestjs/common";
import type { AuthPrincipal } from "../src/auth/auth.types";
import { PeopleController } from "../src/people/people.controller";
import type { TenantContextService } from "../src/tenant/tenant-context.service";

const principal: AuthPrincipal = {
  sub: "20000000-0000-4000-8000-000000000002",
  schoolId: "10000000-0000-4000-8000-000000000001",
  role: "SCHOOL_ADMIN",
  email: "admin@example.test",
};

test("form-teacher account linking accepts only active form-teacher logins", async () => {
  let userQuery: Record<string, unknown> | undefined;
  let teacherUpdate: Record<string, unknown> | undefined;
  let auditAction = "";
  const db = {
    teacher: {
      findFirst: async () => ({ id: "teacher-1", userId: null }),
      update: async (args: Record<string, unknown>) => {
        teacherUpdate = args;
        return { id: "teacher-1", userId: "user-1" };
      },
    },
    user: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        userQuery = where;
        return { id: "user-1" };
      },
    },
    auditLog: {
      create: async ({ data }: { data: { action: string } }) => {
        auditAction = data.action;
        return {};
      },
    },
  };
  const tenantContext = {
    get client() {
      return db;
    },
  } as unknown as TenantContextService;
  const controller = new PeopleController(tenantContext);

  await controller.linkFormTeacherAccount(
    "30000000-0000-4000-8000-000000000003",
    { userId: "40000000-0000-4000-8000-000000000004" },
    { principal },
  );

  assert.equal(userQuery?.role, "FORM_TEACHER");
  assert.deepEqual(teacherUpdate?.data, { userId: "user-1" });
  assert.equal(auditAction, "people.teacher_account.linked");
});

test("form-teacher account linking rejects other account roles", async () => {
  let updated = false;
  const db = {
    teacher: {
      findFirst: async () => ({ id: "teacher-1", userId: null }),
      update: async () => {
        updated = true;
        return {};
      },
    },
    user: { findFirst: async () => null },
    auditLog: { create: async () => ({}) },
  };
  const tenantContext = {
    get client() {
      return db;
    },
  } as unknown as TenantContextService;
  const controller = new PeopleController(tenantContext);

  await assert.rejects(
    controller.linkFormTeacherAccount(
      "30000000-0000-4000-8000-000000000003",
      { userId: "40000000-0000-4000-8000-000000000004" },
      { principal },
    ),
    NotFoundException,
  );
  assert.equal(updated, false);
});
