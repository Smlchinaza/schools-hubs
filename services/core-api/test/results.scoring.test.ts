import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { scoreEntry } from "../src/results/scoring";

test("calculates a weighted total and normalizes component codes", () => {
  const scored = scoreEntry(
    { ca: 10, EXAM: 20 },
    [
      {
        id: "component-ca",
        code: "CA",
        maxScore: new Prisma.Decimal(20),
        weight: new Prisma.Decimal(40),
      },
      {
        id: "component-exam",
        code: "EXAM",
        maxScore: new Prisma.Decimal(40),
        weight: new Prisma.Decimal(60),
      },
    ],
  );

  assert.ok(scored.result);
  assert.equal(scored.result.totalScore.toString(), "50");
  assert.deepEqual(scored.result.scoreSnapshot, { CA: 10, EXAM: 20 });
  assert.deepEqual(
    scored.result.components.map((component) => component.gradingComponentId),
    ["component-ca", "component-exam"],
  );
});

test("requires every configured component", () => {
  const scored = scoreEntry(
    { CA: 10 },
    [
      {
        id: "component-ca",
        code: "CA",
        maxScore: new Prisma.Decimal(20),
        weight: new Prisma.Decimal(40),
      },
      {
        id: "component-exam",
        code: "EXAM",
        maxScore: new Prisma.Decimal(40),
        weight: new Prisma.Decimal(60),
      },
    ],
  );

  assert.equal(scored.error?.code, "MISSING_COMPONENT");
  assert.equal(scored.error?.field, "EXAM");
});

test("rejects scores above the configured maximum", () => {
  const scored = scoreEntry(
    { CA: 21 },
    [
      {
        id: "component-ca",
        code: "CA",
        maxScore: new Prisma.Decimal(20),
        weight: new Prisma.Decimal(100),
      },
    ],
  );

  assert.equal(scored.error?.code, "SCORE_OUT_OF_RANGE");
});

test("accepts valid hundredths despite floating-point representation", () => {
  const scored = scoreEntry(
    { EXAM: 0.29 },
    [
      {
        id: "component-exam",
        code: "EXAM",
        maxScore: new Prisma.Decimal(1),
        weight: new Prisma.Decimal(100),
      },
    ],
  );

  assert.ok(scored.result);
  assert.equal(scored.result.totalScore.toString(), "29");
});
