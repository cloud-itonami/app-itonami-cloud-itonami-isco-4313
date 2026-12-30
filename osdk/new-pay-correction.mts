// A company-approved amendment register is a source, never a grant.
// Its digest is pinned independently by the payroll directory. Use the
// original bytes at review, commit and release, including offline replay.
import {isUint8Array} from "node:util/types";
import {createHash} from "node:crypto";
import {deductionLabels,type PayPlan} from "./new-pay.mts";
import {computeValidationDigest as hash} from "./runtime.mts";

type Scope=Pick<PayPlan,"office"|"contract"|"payDate">;
export type DeductionChange=Scope&{
  document:string;previous:string;sha256:string;
  lines:{column:string;before:string;after:string}[];
};
const header="事業所,契約,支給日,訂正表番号,訂正元,控除項目,訂正前,訂正後";
const code=(s:string)=>typeof s==="string"&&/^[a-z][a-z0-9-]{0,47}$/.test(s);
const pin=(s:string)=>typeof s==="string"&&/^[0-9a-f]{64}$/.test(s);
const yen=(s:string)=>typeof s==="string"&&/^(0|[1-9]\d{0,11})$/.test(s);
function check(ok:unknown):asserts ok{if(!ok)throw Error("pay-correction");}
function digest(bytes:Uint8Array){return createHash("sha256").update(bytes).digest("hex");}

// The entire six-line register has one canonical representation so the
// original can be checked from a journal event, without a path or URL.
export function correctionBytes(c:Omit<DeductionChange,"sha256">){
  check(code(c.office)&&code(c.contract)&&code(c.document)&&pin(c.previous)&&
    typeof c.payDate==="string"&&/^[1-9]\d{3}-\d\d-\d\d$/.test(c.payDate)&&
    Number.isFinite(Date.parse(c.payDate))&&new Date(c.payDate).toISOString().slice(0,10)===c.payDate);
  check(Array.isArray(c.lines)&&c.lines.length===deductionLabels.length);
  const rows=deductionLabels.map((label,i)=>{
    const r=c.lines[i];
    check(r&&r.column===label&&yen(r.before)&&yen(r.after));
    return [c.office,c.contract,c.payDate,c.document,c.previous,label,r.before,r.after].join(",");
  });
  check(c.lines.some(r=>r.before!==r.after));
  return new TextEncoder().encode([header,...rows,""].join("\n"));
}
export function readCorrection(bytes:Uint8Array,plan:Scope):DeductionChange{
  check(isUint8Array(bytes)&&bytes.byteLength>0&&bytes.byteLength<=4096);
  const copy=new Uint8Array(bytes);
  const rows=new TextDecoder("utf-8",{fatal:true}).decode(copy).split("\n");
  check(rows.length===8&&rows[0]===header);
  const [office,contract,payDate,document,previous]=rows[1].split(",");
  check(office===plan.office&&contract===plan.contract&&payDate===plan.payDate);
  const lines=rows.slice(1,7).map(row=>{
    const [column,before,after]=row.split(",").slice(5);
    return {column,before,after};
  });
  const change={office,contract,payDate,document,previous,lines,sha256:digest(copy)};
  check(digest(correctionBytes(change))===change.sha256);
  return change;
}
export function correctedPlan(original:PayPlan,bytes:Uint8Array){
  const change=readCorrection(bytes,original);
  const plan=structuredClone(original);
  for(const [i,key] of deductionLabels.entries()){
    check(plan.deductions[key]===change.lines[i].before);
    plan.deductions[key]=change.lines[i].after;
  }
  plan.revision=change.document;
  return {plan,sha256:change.sha256};
}
type State={subject:string;parts?:{deductions:string};withheld:string;correction?:DeductionChange};
export function checkTransition(scope:string,prior:State|undefined,previous:string|null,now:State){
  const c=now.correction;
  if(!prior){check(!c);return;}
  if(!prior.parts||!now.parts){
    // Historical v1 entries predate per-item digests. No amendment may
    // claim a baseline that cannot be independently reconstructed.
    check(!c&&!prior.correction&&!prior.parts);
    if(now.parts)check(prior.subject===now.subject&&prior.withheld===now.withheld);
    return;
  }
  if(prior.parts.deductions===now.parts.deductions){
    check(prior.withheld===now.withheld&&JSON.stringify(c)===JSON.stringify(prior.correction));
    return;
  }
  check(c&&c.previous===previous&&pin(c.sha256)&&digest(correctionBytes(c))===c.sha256);
  check(scope==="payroll."+c.office+"."+c.payDate.slice(0,7)+"."+c.contract+".generated");
  for(const [side,e] of [["before",prior],["after",now]] as const){
    const values=c.lines.map(r=>r[side]);
    check(hash({values})===e.parts!.deductions&&String(values.reduce((n,v)=>n+BigInt(v),0n))===e.withheld);
  }
}
