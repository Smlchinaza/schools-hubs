import assert from "node:assert/strict";
import test from "node:test";
import { Reflector } from "@nestjs/core";
import { ForbiddenException } from "@nestjs/common";
import { RolesGuard } from "../src/auth/roles.guard";

test("RolesGuard denies a principal without a required role", () => {
  const reflector = {
    getAllAndOverride: () => ["PLATFORM_ADMIN"],
  } as Reflector;
  const guard = new RolesGuard(reflector);
  const context = {
    getHandler: () => function handler() {},
    getClass: () => class TestController {},
    switchToHttp: () => ({
      getRequest: () => ({
        principal: {
          sub: "20000000-0000-4000-8000-000000000002",
          schoolId: "10000000-0000-4000-8000-000000000001",
          role: "SCHOOL_ADMIN",
          email: "admin@greenfield.local",
        },
      }),
    }),
  };
  assert.throws(() => guard.canActivate(context as never), ForbiddenException);
});

test("Vet API RolesGuard denies a principal outside Exam Officer or HOD roles", () => {
  const reflector = {
    getAllAndOverride: () => ["EXAM_OFFICER", "HOD"],
  } as Reflector;
  const guard = new RolesGuard(reflector);
  const context = {
    getHandler: () => function handler() {},
    getClass: () => class TestController {},
    switchToHttp: () => ({
      getRequest: () => ({
        principal: {
          sub: "20000000-0000-4000-8000-000000000002",
          schoolId: "10000000-0000-4000-8000-000000000001",
          role: "SUBJECT_TEACHER",
          email: "teacher@example.test",
        },
      }),
    }),
  };

  assert.throws(() => guard.canActivate(context as never), ForbiddenException);
});
