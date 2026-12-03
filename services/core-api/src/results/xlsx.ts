import ExcelJS from "exceljs";

export class XlsxSyntaxError extends Error {}

export type ParsedXlsx = {
  headers: string[];
  records: Array<{ line: number; values: string[] }>;
};

function decodeBase64(value: string): Buffer {
  const base64 = value.includes(",") ? value.slice(value.indexOf(",") + 1) : value;
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64) || base64.length % 4 !== 0) {
    throw new XlsxSyntaxError("XLSX data must be valid base64.");
  }
  const buffer = Buffer.from(base64, "base64");
  if (buffer.length < 4 || buffer.subarray(0, 2).toString("hex") !== "504b") {
    throw new XlsxSyntaxError("XLSX data must be a valid OOXML workbook.");
  }
  return buffer;
}

function cellText(cell: ExcelJS.Cell): string {
  if (typeof cell.value === "number") {
    return String(cell.value);
  }
  if (typeof cell.value === "string") {
    return cell.value.trim();
  }
  if (typeof cell.value === "boolean") {
    return String(cell.value);
  }
  if (cell.value instanceof Date) {
    return cell.value.toISOString();
  }
  if (typeof cell.value === "object" && cell.value !== null) {
    if ("text" in cell.value && typeof cell.value.text === "string") {
      return cell.value.text.trim();
    }
    if ("result" in cell.value && typeof cell.value.result === "number") {
      return String(cell.value.result);
    }
  }
  return "";
}

export async function parseXlsx(base64: string): Promise<ParsedXlsx> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(decodeBase64(base64) as never);
  } catch (error) {
    if (error instanceof XlsxSyntaxError) {
      throw error;
    }
    throw new XlsxSyntaxError("The XLSX workbook could not be parsed.");
  }
  const worksheet = workbook.worksheets[0];
  if (!worksheet) {
    throw new XlsxSyntaxError("The XLSX workbook has no worksheets.");
  }

  const firstRow = worksheet.getRow(1);
  const columnCount = Math.max(
    worksheet.columnCount,
    firstRow.cellCount,
  );
  const rawHeaders = Array.from({ length: columnCount }, (_, index) =>
    cellText(firstRow.getCell(index + 1)).trim().toLowerCase(),
  );
  let lastHeaderIndex = rawHeaders.length - 1;
  while (lastHeaderIndex >= 0 && rawHeaders[lastHeaderIndex].length === 0) {
    lastHeaderIndex -= 1;
  }
  const headers = rawHeaders.slice(0, lastHeaderIndex + 1);
  if (headers.length === 0) {
    throw new XlsxSyntaxError("The XLSX header row is empty.");
  }
  const seenHeaders = new Set<string>();
  for (const header of headers) {
    if (header.length === 0) {
      continue;
    }
    if (seenHeaders.has(header)) {
      throw new XlsxSyntaxError("XLSX headers must be unique.");
    }
    seenHeaders.add(header);
  }

  const records: ParsedXlsx["records"] = [];
  for (let rowNumber = 2; rowNumber <= worksheet.rowCount; rowNumber += 1) {
    const row = worksheet.getRow(rowNumber);
    if (row.cellCount === 0) {
      continue;
    }
    records.push({
      line: rowNumber,
      values: headers.map((_, index) =>
        cellText(row.getCell(index + 1)),
      ),
    });
  }
  return { headers, records };
}
