export type CsvRecord = {
  line: number;
  values: string[];
};

export type ParsedCsv = {
  headers: string[];
  records: CsvRecord[];
};

export class CsvSyntaxError extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(message);
    this.name = "CsvSyntaxError";
  }
}

export function parseCsv(input: string): ParsedCsv {
  input = input.replace(/^\uFEFF/, "");
  const rows: CsvRecord[] = [];
  let values: string[] = [];
  let field = "";
  let line = 1;
  let rowLine = 1;
  let quoted = false;
  let closedQuote = false;
  let fieldStarted = false;

  const pushField = () => {
    values.push(field.trim());
    field = "";
    fieldStarted = false;
    closedQuote = false;
  };
  const pushRow = () => {
    pushField();
    if (values.some((value) => value.length > 0)) {
      rows.push({ line: rowLine, values });
    }
    values = [];
    rowLine = line + 1;
  };

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (quoted) {
      if (character === '"') {
        if (input[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
          closedQuote = true;
        }
      } else {
        field += character;
        if (character === "\n") {
          line += 1;
        } else if (character === "\r" && input[index + 1] !== "\n") {
          line += 1;
        }
      }
      continue;
    }

    if (closedQuote) {
      if (character === "," || character === "\n" || character === "\r") {
        if (character === ",") {
          pushField();
        } else {
          if (character === "\r" && input[index + 1] === "\n") {
            index += 1;
          }
          pushRow();
          line += 1;
        }
      } else if (character !== " " && character !== "\t") {
        throw new CsvSyntaxError("Unexpected character after a quoted field", line);
      }
      continue;
    }

    if (character === '"') {
      if (fieldStarted || field.length > 0) {
        throw new CsvSyntaxError("Quote found inside an unquoted field", line);
      }
      quoted = true;
      fieldStarted = true;
    } else if (character === ",") {
      pushField();
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && input[index + 1] === "\n") {
        index += 1;
      }
      pushRow();
      line += 1;
    } else {
      field += character;
      if (character !== " " && character !== "\t") {
        fieldStarted = true;
      }
    }
  }

  if (quoted) {
    throw new CsvSyntaxError("Unclosed quoted field", rowLine);
  }
  if (values.length > 0 || field.length > 0 || fieldStarted || closedQuote) {
    pushRow();
  }

  const headerRow = rows.shift();
  if (!headerRow) {
    throw new CsvSyntaxError("CSV must include a header row", 1);
  }

  const headers = headerRow.values.map((header) => header.toLowerCase());
  if (headers.some((header) => !header)) {
    throw new CsvSyntaxError("CSV headers cannot be empty", headerRow.line);
  }
  if (new Set(headers).size !== headers.length) {
    throw new CsvSyntaxError("CSV headers must be unique", headerRow.line);
  }

  for (const record of rows) {
    if (record.values.length !== headers.length) {
      throw new CsvSyntaxError(
        `Expected ${headers.length} columns but found ${record.values.length}`,
        record.line,
      );
    }
  }

  return { headers, records: rows };
}
