import assert from "node:assert/strict";
import test from "node:test";
import { gradeForScore } from "../src/results/grading";

const boundaries = [
  { grade: "F", minimumScore: 0 },
  { grade: "E", minimumScore: 40 },
  { grade: "D", minimumScore: 45 },
  { grade: "C", minimumScore: 60 },
  { grade: "B", minimumScore: 70 },
  { grade: "A", minimumScore: 75 },
];

test("resolves configured grades at and between boundaries", () => {
  assert.equal(gradeForScore(0, boundaries), "F");
  assert.equal(gradeForScore(39.99, boundaries), "F");
  assert.equal(gradeForScore(40, boundaries), "E");
  assert.equal(gradeForScore(74.99, boundaries), "B");
  assert.equal(gradeForScore(75, boundaries), "A");
  assert.equal(gradeForScore(100, boundaries), "A");
});

test("does not mutate configured boundaries and reports missing matches", () => {
  const unsorted = [boundaries[2], boundaries[0], boundaries[1]];
  assert.equal(gradeForScore(45, unsorted), "D");
  assert.deepEqual(unsorted, [boundaries[2], boundaries[0], boundaries[1]]);
  assert.equal(gradeForScore(10, [{ grade: "A", minimumScore: 20 }]), null);
});

test("rejects a non-finite score", () => {
  assert.throws(() => gradeForScore(Number.NaN, boundaries), RangeError);
});
