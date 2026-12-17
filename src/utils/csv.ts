type CsvValue = string | number | boolean | Date | null | undefined;

// Spreadsheet apps run cells starting with these characters as formulas.
const FORMULA_PREFIX = /^[=+\-@\t\r]/;

const formatCell = (value: CsvValue): string => {
  if (value === null || value === undefined) {
    return "";
  }

  let text = value instanceof Date ? value.toISOString() : String(value);

  // Neutralise CSV formula injection.
  if (typeof value === "string" && FORMULA_PREFIX.test(text)) {
    text = `'${text}`;
  }

  if (/[",\r\n]/.test(text)) {
    text = `"${text.replace(/"/g, '""')}"`;
  }

  return text;
};

// Build a CSV document (RFC 4180, CRLF line endings).
export const toCsv = (headers: string[], rows: CsvValue[][]): string => {
  return [headers, ...rows]
    .map((row) => row.map(formatCell).join(","))
    .join("\r\n");
};
