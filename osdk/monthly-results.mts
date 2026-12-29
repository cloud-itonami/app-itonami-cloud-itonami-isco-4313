// Japanese monthly final results, distinct from payroll.mf.schema's flat comparison file.
// Decoded UTF-8 strings only. This evidence import neither runs payroll nor authorizes a payment.
import { assertGreenCrossSafe } from "./runtime.mts";

export function refuse(code: string): never { throw new Error(code); }

function* records(csv: string) {
  if (!csv || csv.length > 8_000_000 || /[\u0000\ufffd]/u.test(csv)) refuse("encoding-or-size");
  const text = csv.replace(/^\uFEFF/u, "");
  let i = 0;
  while (i < text.length) {
    const fields: string[] = [];
    for (;;) {
      if (fields.length >= 1024) refuse("column-limit");
      let field = "";
      if (text[i] === '"') {
        i++;
        for (;;) {
          const end = text.indexOf('"', i);
          if (end === -1) refuse("unterminated");
          field += text.slice(i, end);
          i = end + 1;
          if (text[i] !== '"') break;
          field += '"';
          i++;
        }
      } else {
        const start = i;
        while (i < text.length && text[i] !== "," && text[i] !== "\r" && text[i] !== "\n") {
          if (text[i] === '"') refuse("quote");
          i++;
        }
        field = text.slice(start, i);
      }
      fields.push(field);
      if (i === text.length) break;
      const separator = text[i++];
      if (separator === ",") continue;
      if (separator === "\r" && text[i] === "\n") i++;
      else if (separator !== "\n" && separator !== "\r") refuse("separator");
      break;
    }
    yield fields;
  }
}

export type Period = Readonly<{ office: string; month: string }>;
export type Layout = Readonly<{
  version: string;
  attendance: readonly string[];
  earnings: readonly string[];
  deductions: readonly string[];
}>;
export const standard = ["健康保険料","介護保険料","厚生年金保険料","雇用保険料","所得税","住民税"] as const;

// Independently scoped roster and ledger controls. Keys are opaque references, not personal names.
export type Control = Period & {
  worker: string; contract: string; employeeNumber: string;
  gross: string; withheld: string; net: string;
  bank: string | null; cash: string | null; inKind: string | null;
  // Annual ledger labels, e.g. 基本給(支給), 所得税(控除). Null is not recorded; "0" is recorded.
  items: Readonly<Record<string, string | null>>;
};
export type File = Period & { filename: string; csv: string };
const id = (s: string) => typeof s === "string" && /^[a-z0-9][a-z0-9-]{0,47}$/u.test(s);
export function collection(scope: Period) {
  if (!id(scope.office) || typeof scope.month !== "string" || !/^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/u.test(scope.month)) refuse("scope");
  return "payroll." + scope.office + "." + scope.month;
}
function amount(s: string) {
  if (typeof s !== "string" || !/^(?:0|-?[1-9]\d{0,14})$/u.test(s)) refuse("amount");
  return BigInt(s);
}

const rate = /\((月給|時給|日給)\)$/u;
export function readResults(scope: Period, layout: Layout, controls: readonly Control[], file: File) {
  const key = collection(scope);
  if (collection(file) !== key || !controls.length || !layout.version) refuse("scope");
  const m = /^確定結果_([1-9]\d{3})年(\d\d)月(\d\d)日支給\.csv$/u.exec(file.filename) ?? refuse("filename");
  const date = m.slice(1).join("-");
  if (!date.startsWith(scope.month + "-") || !Number.isFinite(Date.parse(date))
    || new Date(date).toISOString().slice(0,10) !== date) refuse("pay-date");

  // Never infer earning/deduction/attendance roles for new columns. The host supplies a reviewed layout.
  const expected = ["Version","従業員識別子","従業員番号","姓","名",...layout.attendance,
    ...layout.earnings,...layout.deductions,"備考欄"];
  const input = records(file.csv);
  const header = input.next().value ?? refuse("header");
  if (new Set(expected).size !== expected.length || header.length !== expected.length
    || header.some((s,i) => s !== expected[i] || !s.trim())
    || layout.earnings.some(s => !rate.test(s)) || !layout.earnings.length
    || !standard.every(s => layout.deductions.includes(s))
    || [...layout.deductions,...layout.attendance].some(s => rate.test(s))) refuse("layout");

  const roster = new Map<string,Control>();
  const contracts = new Set<string>(), numbers = new Set<string>();
  for (const c of controls) {
    if (collection(c) !== key || !id(c.contract) || !c.worker || c.worker !== c.worker.trim()
        || !c.employeeNumber || c.employeeNumber !== c.employeeNumber.trim()
        || roster.has(c.worker) || contracts.has(c.contract) || numbers.has(c.employeeNumber)) refuse("roster");
    roster.set(c.worker,c);
    contracts.add(c.contract);
    numbers.add(c.employeeNumber);
  }

  const rows = [];
  for (const fields of input) {
    if (fields.length !== header.length || fields[0] !== layout.version) refuse("row");
    const c = roster.get(fields[1]) ?? refuse("missing-or-duplicate-worker");
    if (c.employeeNumber !== fields[2]) refuse("number");
    roster.delete(fields[1]);
    const items = new Map<string,string>();
    const populated: { column: string; side: string; yen: string }[] = [];
    let gross = 0n, withheld = 0n, earningsCount = 0, deductionCount = 0;
    let offset = 5 + layout.attendance.length;
    for (const column of [...layout.earnings,...layout.deductions]) {
      const value = fields[offset++];
      if (value === "") continue;
      const yen = amount(value);
      const isPay = rate.test(column);
      const name = isPay ? column.replace(rate,"(支給)") : column + "(控除)";
      if (items.has(name)) refuse("multiple-rates");
      items.set(name,value);
      populated.push({column, side:isPay ? "earning" : "deduction", yen:value});
      if (isPay) { gross += yen; earningsCount++; }
      else { withheld += yen; deductionCount++; }
    }
    if (!earningsCount || !deductionCount) refuse("missing-components");
    const recorded = new Map(Object.entries(c.items).filter(([,v])=>v!==null));
    if (items.size !== recorded.size || [...items].some(([k,v])=>recorded.get(k)!==v)) refuse("component-mismatch");
    const net = gross - withheld;
    if (amount(c.gross) !== gross || amount(c.withheld) !== withheld || amount(c.net) !== net) refuse("ledger-mismatch");
    const methods = [c.cash,c.bank,c.inKind];
    for (const v of methods) if (v !== null) amount(v);
    const allocation = methods.some(v=>v===null) ? "unknown"
      : methods.reduce<bigint>((sum,v)=>sum+amount(v!),0n) !== net ? "mismatch"
      : net < 0n || methods.some(v=>amount(v!)<0n) ? "negative" : "matched";
    const attendance = layout.attendance.map((column,i)=>({column,raw:fields[i+5]}));
    // Discard personal identity fields, free text and remarks before persistence.
    const data = { contract:c.contract, date, gross:c.gross, withheld:c.withheld, net:c.net,
      cash:c.cash, bank:c.bank, inKind:c.inKind, allocation, populated, attendance };
    const payload = JSON.stringify(data);
    assertGreenCrossSafe({payload});
    if (payload.length>65536) refuse("size");
    rows.push(data);
  }
  if (roster.size || !rows.length) refuse("incomplete-roster");
  return rows.toSorted((a,b)=>a.contract.localeCompare(b.contract,"en"));
}

export type Result = ReturnType<typeof readResults>[number];
