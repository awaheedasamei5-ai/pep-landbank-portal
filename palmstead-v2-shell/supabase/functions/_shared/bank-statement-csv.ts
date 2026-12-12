export type BankStatementImportLine = {
  date: string;
  description: string;
  reference: string;
  amount: string;
};

const columns = ["date", "description", "reference", "amount"];

function parseCsv(source: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let closedQuote = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (char === '"') {
      if (quoted && source[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (quoted) {
        quoted = false;
        closedQuote = true;
      } else if (!cell && !closedQuote) {
        quoted = true;
      } else {
        throw new Error("The CSV has a misplaced quotation mark.");
      }
    } else if (char === "," && !quoted) {
      row.push(cell);
      cell = "";
      closedQuote = false;
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && source[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
      cell = "";
      closedQuote = false;
    } else {
      if (closedQuote) throw new Error("The CSV has text after a quoted field.");
      cell += char;
    }
  }
  if (quoted) throw new Error("The CSV has an unfinished quoted field.");
  row.push(cell);
  if (row.some((value) => value.trim())) rows.push(row);
  return rows;
}

export function parseBankStatement(source: string): BankStatementImportLine[] {
  const rows = parseCsv(source.replace(/^\uFEFF/, ""));
  const header = rows.shift()?.map((value) => value.trim().toLowerCase());
  if (!header || header.length !== columns.length || columns.some((name, index) => header[index] !== name))
    throw new Error("Use the CSV columns Date, Description, Reference, Amount in that order.");
  if (!rows.length || rows.length > 500) throw new Error("A statement needs 1–500 transaction rows.");
  return rows.map((row, index) => {
    const [date, description, reference, amount] = row.map((value) => value.trim());
    const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null;
    if (
      row.length !== 4 ||
      !parsedDate ||
      Number.isNaN(parsedDate.getTime()) ||
      parsedDate.toISOString().slice(0, 10) !== date ||
      description.length < 2 ||
      description.length > 500 ||
      reference.length > 200 ||
      !/^-?\d{1,15}\.\d{2}$/.test(amount) ||
      Number(amount) === 0
    )
      throw new Error(`Check CSV row ${index + 2}. Dates must be YYYY-MM-DD; signed amounts need two decimals.`);
    return { date, description, reference, amount };
  });
}

