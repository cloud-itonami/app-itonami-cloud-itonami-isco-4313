import type { Result } from "./monthly-results.mts";

// The host authenticates the person/contract mapping and reads the approved
// evidence register independently. Neither amounts nor names establish identity.
export type Component="director"|"fixed";
export type Term={
  office:string; contract:string; component:Component; document:string;
  status:"draft"|"extracted"|"approved"|"withdrawn";
  basis:"pay-date"|"work-period"; from:string; through:string|null;
  amount:string; base:string|null;
};
export type Observation={
  office:string; contract:string; date:string;
  work:{from:string;through:string}|null;
  director:string|null; fixed:string|null; base:string|null;
};
type Access=(office:string,contract:string,date:string,document:string|null)=>boolean;
const ok=(s:string)=>typeof s==="string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(s);
function day(s:string){
  return typeof s==="string" && /^[1-9]\d{3}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s))
    && new Date(s).toISOString().slice(0,10)===s;
}
function amount(s:string|null) {
  if(s===null)return null;
  if(typeof s!=="string"||!/^(?:0|-?[1-9]\d{0,14})$/.test(s))throw Error("amount");
  return BigInt(s);
}
const own=(o:object,k:string)=>Object.prototype.hasOwnProperty.call(o,k);
const present=(v:string|null)=>v!==null&&v!=="0";

export function observePay(office:string,result:Result,work:Observation["work"]):Observation {
  const get=(column:string)=>{
    const fields=result.populated.filter(p=>p.column===column);
    if(fields.length>1||fields.some(x=>x.side!=="earning"))throw Error("pay-column");
    return fields[0]?.yen??null;
  };
  return {office,contract:result.contract,date:result.date,work,director:get("役員報酬(月給)"),
    fixed:get("固定残業手当（みなし）(月給)"),base:get("基本給(月給)")};
}

export function compareTerms(office:string,observations:Observation[],register:Term[],allow:Access) {
  if(!ok(office)||!Array.isArray(observations)||!observations.length||observations.length>5000||
    !Array.isArray(register)||register.length>5000)throw Error("bounds");
  const entries=new Map<string,Term[]>(),seen=new Set<string>(),docs=new Set<string>();
  const status=["draft","extracted","approved","withdrawn"];
  for(const t of register){
    if(t.office!==office||!ok(t.contract)||!ok(t.document)||!["pay-date","work-period"].includes(t.basis)||
      !["director","fixed"].includes(t.component)||!status.includes(t.status)||!own(t,"through"))throw Error("term");
    if((amount(t.amount)??-1n)<0n||t.base!==null&&(amount(t.base)??-1n)<0n)throw Error("term-amount");
    const key=t.contract+"."+t.component;
    if(docs.has(key+"."+t.document))throw Error("duplicate-document");
    docs.add(key+"."+t.document);
    if(t.status==="withdrawn")continue;
    const batch=entries.get(key)??[];
    batch.push(t);entries.set(key,batch);
  }
  const checks=[];
  for(const o of observations){
    if(o.office!==office||!ok(o.contract)||!day(o.date)||allow(office,o.contract,o.date,null)!==true)throw Error("scope");
    const key=o.contract+"."+o.date;
    if(seen.has(key))throw Error("duplicate-result");
    seen.add(key);
    amount(o.director);amount(o.fixed);amount(o.base);
    if(o.work!==null&&(!day(o.work.from)||!day(o.work.through)||o.work.from>o.work.through))throw Error("work-period");
    for(const component of ["director","fixed"] as const){
      const recorded=o[component];
      const possible=entries.get(o.contract+"."+component)??[];
      const candidates:Term[]=[];
      const issues=new Set<string>();
      const dual=present(o.director)&&present(o.fixed);
      for(const t of possible){
        if(allow(office,o.contract,o.date,t.document)!==true)throw Error("access");
        const range=t.basis==="pay-date"?{from:o.date,through:o.date}:o.work;
        const invalid=!day(t.from)||(t.through!==null&&(!day(t.through)||t.through<t.from));
        if(invalid)issues.add("term-date");
        else if(!range)issues.add("work-period-unknown");
        else{
          if(range.through<t.from||t.through!==null&&range.from>t.through)continue;
          if(range.from<t.from||t.through!==null&&range.through>t.through)issues.add("partial-period");
        }
        candidates.push(t);
      }
      if(!present(recorded)&&!candidates.length)continue;
      if(!candidates.length)issues.add("no-term");
      if(dual)issues.add("dual-role");
      if(recorded===null)issues.add("blank-pay");
      if(recorded?.startsWith("-"))issues.add("adjustment");
      const terms=candidates.toSorted((a,b)=>b.from.localeCompare(a.from)||a.document.localeCompare(b.document));
      // Compare the latest textual candidate for review only. Conflicts stay
      // unresolved, even if one value happens to match the payment.
      const chosen=terms[0];
      if(terms.some(t=>t.status!=="approved"))issues.add("unverified-source");
      if(terms.some(t=>t.through===null))issues.add("end-unconfirmed");
      if(terms.some(t=>t.amount!==chosen.amount||t.base!==chosen.base||t.basis!==chosen.basis))issues.add("overlap");
      let delta:string|null=null,baseMatch:boolean|null=null;
      if(chosen){
        if(recorded!==null)delta=String(BigInt(recorded)-BigInt(chosen.amount));
        if(delta!==null&&delta!=="0")issues.add("amount-mismatch");
        if(component==="fixed"){
          if(o.base!==null&&chosen.base!==null)baseMatch=o.base===chosen.base;
          if(baseMatch!==true)issues.add("base-review");
        }
      }
      checks.push({contract:o.contract,date:o.date,component,recorded,reference:chosen?.amount??null,
        documents:terms.map(t=>t.document),delta,baseMatch,issues:[...issues].sort(),
        status:issues.size?"review":"item-agrees"});
    }
  }
  return checks;
}

// Pure arithmetic under an explicitly supplied agreement. This does not classify
// work, decide which premiums may be offset or assert that wages were paid.
export function fixedAllowance(input:{
  guaranteed:string;priced:Record<"extra"|"overtime"|"night"|"holiday",string>;
  included:("extra"|"overtime"|"night"|"holiday")[];reportedTopUp:string|null;
}){
  const {guaranteed,priced,included,reportedTopUp}=input;
  const codes=["extra","overtime","night","holiday"] as const;
  if(!Array.isArray(included)||!included.length||new Set(included).size!==included.length||
     included.some(k=>!codes.includes(k))||Object.keys(priced).length!==codes.length)throw Error("coverage");
  const floor=amount(guaranteed);
  if(floor===null||floor<=0n)throw Error("guarantee");
  let covered=0n,outside=0n;
  for(const k of codes){
    const v=amount(priced[k]);
    if(!own(priced,k)||v===null||v<0n)throw Error("unpriced");
    if(included.includes(k))covered+=v;else outside+=v;
  }
  const topUp=covered>floor?covered-floor:0n;
  const extra=amount(reportedTopUp);
  return {covered:String(covered),outside:String(outside),topUp:String(topUp),
    total:String(floor+topUp+outside),topUpMatches:extra===null?null:extra===topUp};
}
