// Read-only handoff for the Kaikei legacy journal reader. This produces a draft, never a posting.
// The host separately authenticates the source, supplies the chart and approves the accounting date.
import { assertGreenCrossSafe, computeValidationDigest } from "./runtime.mts";
import { collection, refuse, type Period } from "./monthly-results.mts";

type Figure = { amount: number | null; provenance: string };
const labels = ["income-tax-withheld","health-insurance-withheld","care-insurance-withheld",
  "employees-pension-withheld","employment-insurance-withheld","resident-tax-withheld"] as const;
export type Payslip = {
  document_type:string; employer_id:string; contract_id:string; period:string;
  currency:string; disposition:string; gross:Figure; deduction_total:Figure; net:Figure;
  deductions:Record<string,Figure>;
};
export type Accounts = {
  wages:string; incomeTax:string; socialInsurance:string; employmentInsurance:string;
  residentTax:string; payable:string;
};
export type Draft = {
  op:string; "source-doc":string; memo:string;
  lines:{side:string;account:string;amount:number;currency:string}[];
};

function yen(f:Figure) {
  if (!f || !["derived","declared"].includes(f.provenance) || typeof f.amount!=="number"
      || !Number.isSafeInteger(f.amount) || f.amount<0 || f.amount>900_000_000_000_000) refuse("unresolved-figure");
  return f.amount;
}
function cell(value:string) {
  if (!value || value.trim()!==value || /^[=+@-]|[\u0000-\u001f]/u.test(value)) refuse("journal-cell");
  return '"'+value.replaceAll('"','""')+'"';
}

export function previewJournal(
  scope:Period & {contract:string; number:string; postingDate:string},
  accounts:Accounts, payslip:Payslip, request:Draft,
  authorize:(key:string,contract:string,digest:string)=>boolean,
) {
  const key=collection(scope);
  const {office,month,contract,number,postingDate}=scope;
  if (!/^[a-z0-9][a-z0-9-]{0,47}$/u.test(contract) || !/^[1-9]\d{0,19}$/u.test(number)
    || !/^\d{4}-\d\d-\d\d$/u.test(postingDate) || !postingDate.startsWith(month+"-")
    || !Number.isFinite(Date.parse(postingDate)) || new Date(postingDate).toISOString().slice(0,10)!==postingDate
    || payslip.document_type!=="payslip" || payslip.employer_id!==office || payslip.contract_id!==contract
    || payslip.period!==month || payslip.currency!=="JPY" || payslip.disposition!=="commit"
    || request.op!=="draft-entry" || request["source-doc"]!==contract
    || request.memo!=="payroll "+month) refuse("draft-scope");
  const d=payslip.deductions;
  if(Object.keys(d).length!==labels.length || labels.some(k=>!Object.hasOwn(d,k))) refuse("deduction-coverage");
  const [income,health,care,pension,employment,resident]=labels.map(k=>yen(d[k]));
  const gross=yen(payslip.gross),net=yen(payslip.net),total=yen(payslip.deduction_total);
  const social=health+care+pension;
  if(!gross || !net || gross!==net+total || total!==income+social+employment+resident) refuse("draft-balance");
  const lines=[
    {side:"dr",account:accounts.wages,amount:gross},
    {side:"cr",account:accounts.incomeTax,amount:income},
    {side:"cr",account:accounts.socialInsurance,amount:social},
    {side:"cr",account:accounts.employmentInsurance,amount:employment},
    {side:"cr",account:accounts.residentTax,amount:resident},
    {side:"cr",account:accounts.payable,amount:net},
  ].filter(line=>line.amount!==0);
  if(lines.length!==request.lines.length || lines.some(({account,side,amount},i)=>{
    const line=request.lines[i];
    return !line || line.currency!=="JPY" || line.account!==account || line.side!==side || line.amount!==amount;
  })) refuse("draft-detail");
  // The emitted file contains no worker name, contract ID, address or payment instructions.
  const header="取引No,取引日,借方勘定科目,借方補助科目,借方税区分,借方部門,借方金額(円),貸方勘定科目,貸方補助科目,貸方税区分,貸方部門,貸方金額(円),摘要,タグ,メモ";
  const body=lines.map(({account,side,amount})=>{
    const leg=[cell(account),"","","",String(amount)],blank=["","","","",""];
    return [number,postingDate.replaceAll("-","/"),...(side==="dr"?leg:blank),...(side==="cr"?leg:blank),
      "給与 "+month,"",""].join(",");
  });
  const csv=[header,...body].join("\r\n")+"\r\n";
  assertGreenCrossSafe({csv});
  const digest=computeValidationDigest({key,contract,number,postingDate,csv});
  if(authorize(key,contract,digest)!==true) refuse("access");
  return {state:"draft" as const,digest,csv};
}
