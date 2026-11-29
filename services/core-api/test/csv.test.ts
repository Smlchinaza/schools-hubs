import assert from "node:assert/strict";
import test from "node:test";
import { CsvSyntaxError, parseCsv } from "../src/people/csv";

test("parseCsv handles quoted commas, escaped quotes, and embedded newlines", () => {
  const parsed = parseCsv(
    '\uFEFFadmission_number,name\r\nS1,"Ama, ""Queen""\nOkafor"\r\nS2,Sam\r\n',
  );

  assert.deepEqual(parsed.headers, ["admission_number", "name"]);
  assert.deepEqual(parsed.records, [
    { line: 2, values: ["S1", 'Ama, "Queen"\nOkafor'] },
    { line: 4, values: ["S2", "Sam"] },
  ]);
});

test("parseCsv rejects duplicate headers and rows with the wrong number of columns", () => {
  assert.throws(
    () => parseCsv("name, NAME\nAda,Ada"),
    (error: unknown) =>
      error instanceof CsvSyntaxError && error.message === "CSV headers must be unique",
  );
  assert.throws(
    () => parseCsv("name,email\nAda"),
    (error: unknown) =>
      error instanceof CsvSyntaxError &&
      error.line === 2 &&
      error.message === "Expected 2 columns but found 1",
  );
});

test("parseCsv reports unclosed quoted fields", () => {
  assert.throws(
    () => parseCsv('name,email\n"Ada,ada@example.com'),
    (error: unknown) =>
      error instanceof CsvSyntaxError && error.message === "Unclosed quoted field",
  );
});
