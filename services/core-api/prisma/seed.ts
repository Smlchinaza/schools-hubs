import "dotenv/config";
import "reflect-metadata";
import argon2 from "argon2";
import { PrismaClient, SchoolSubscriptionStatus, UserRole } from "@prisma/client";

const prisma = new PrismaClient();

const schoolAId = "10000000-0000-4000-8000-000000000001";
const schoolBId = "10000000-0000-4000-8000-000000000002";
const platformAdminId = "20000000-0000-4000-8000-000000000001";
const schoolAAdminId = "20000000-0000-4000-8000-000000000002";
const schoolBAdminId = "20000000-0000-4000-8000-000000000003";

async function main() {
  const platformPassword = process.env.SEED_PLATFORM_PASSWORD ?? "ChangeMe-Local-Only!";
  const schoolPassword = process.env.SEED_SCHOOL_PASSWORD ?? "ChangeMe-Local-Only!";

  await prisma.school.upsert({
    where: { id: schoolAId },
    update: {},
    create: {
      id: schoolAId,
      name: "Greenfield Secondary School",
      state: "Lagos",
      subscriptionStatus: SchoolSubscriptionStatus.ACTIVE,
    },
  });

  await prisma.school.upsert({
    where: { id: schoolBId },
    update: {},
    create: {
      id: schoolBId,
      name: "Bluecrest Secondary School",
      state: "FCT",
      subscriptionStatus: SchoolSubscriptionStatus.ACTIVE,
    },
  });

  await prisma.user.upsert({
    where: { email: "platform@schoolshubs.local" },
    update: {},
    create: {
      id: platformAdminId,
      email: "platform@schoolshubs.local",
      name: "Platform Administrator",
      passwordHash: await argon2.hash(platformPassword),
      role: UserRole.PLATFORM_ADMIN,
      schoolId: null,
    },
  });

  await prisma.user.upsert({
    where: { email: "admin@greenfield.local" },
    update: {},
    create: {
      id: schoolAAdminId,
      schoolId: schoolAId,
      email: "admin@greenfield.local",
      name: "Greenfield Administrator",
      passwordHash: await argon2.hash(schoolPassword),
      role: UserRole.SCHOOL_ADMIN,
    },
  });

  await prisma.user.upsert({
    where: { email: "admin@bluecrest.local" },
    update: {},
    create: {
      id: schoolBAdminId,
      schoolId: schoolBId,
      email: "admin@bluecrest.local",
      name: "Bluecrest Administrator",
      passwordHash: await argon2.hash(schoolPassword),
      role: UserRole.SCHOOL_ADMIN,
    },
  });

  console.log("Seeded platform admin and two tenant schools.");
}

main()
  .catch((error) => {
    console.error("Seed failed.", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
