import assert from "node:assert/strict";
import test from "node:test";
import ExcelJS from "exceljs";
import { parseXlsx, XlsxSyntaxError } from "../src/results/xlsx";

async function workbookBase64(setup: (workbook: ExcelJS.Workbook) => void): Promise<string> {
  const workbook = new ExcelJS.Workbook();
  setup(workbook);
  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer).toString("base64");
}

test("parseXlsx rejects malformed XLSX workbooks", async () => {
  await assert.rejects(
    parseXlsx("not-base64"),
    (error: unknown) =>
      error instanceof XlsxSyntaxError &&
      error.message === "XLSX data must be valid base64.",
  );
  await assert.rejects(
    parseXlsx(Buffer.from("PK-not-an-ooxml-workbook").toString("base64")),
    (error: unknown) =>
      error instanceof XlsxSyntaxError &&
      error.message === "The XLSX workbook could not be parsed.",
  );
});

test("parseXlsx rejects duplicate normalized headers", async () => {
  const base64 = await workbookBase64((workbook) => {
    const sheet = workbook.addWorksheet("Scores");
    sheet.addRow(["Admission_Number", " Exam ", "exam"]);
  });

  await assert.rejects(
    parseXlsx(base64),
    (error: unknown) =>
      error instanceof XlsxSyntaxError &&
      error.message === "XLSX headers must be unique.",
  );
});

test("parseXlsx reads cached formula results", async () => {
  const base64 = await workbookBase64((workbook) => {
    const sheet = workbook.addWorksheet("Scores");
    sheet.addRow(["Admission_Number", "Exam"]);
    const row = sheet.addRow(["ST-001"]);
    row.getCell(2).value = { formula: "75*1", result: 75 };
  });

  const parsed = await parseXlsx(base64);

  assert.deepEqual(parsed.headers, ["admission_number", "exam"]);
  assert.deepEqual(parsed.records, [{ line: 2, values: ["ST-001", "75"] }]);
});

test("parseXlsx rejects an empty workbook sheet", async () => {
  const base64 = await workbookBase64((workbook) => {
    workbook.addWorksheet("Empty");
  });

  await assert.rejects(
    parseXlsx(base64),
    (error: unknown) =>
      error instanceof XlsxSyntaxError &&
      error.message === "The XLSX header row is empty.",
  );
});

test("parseXlsx preserves data for row-limit enforcement", async () => {
  const base64 = await workbookBase64((workbook) => {
    const sheet = workbook.addWorksheet("Scores");
    sheet.addRow(["Admission_Number", "Exam"]);
    for (let index = 1; index <= 5_001; index += 1) {
      sheet.addRow([`ST-${index}`, 75]);
    }
  });

  const parsed = await parseXlsx(base64);

  assert.equal(parsed.records.length, 5_001);
});
