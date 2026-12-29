import {filingReport,services,type FilingEvent,type FilingScope} from "./filing-history.mts";

// Expected cases and notification links are inputs from an independent register,
// never inferred from a subject line, a shared screen, time proximity or amount.
export type FilingRegister={
  office:string;year:number;asOf:string;
  expected:{caseId:string;flow:FilingEvent["flow"];followUp:string|null}[];
  links:{notice:string;record:string}[];
};
function exactShape(v:object,keys:string){
  if(!v||Object.keys(v).sort().join(",")!==keys)throw Error("register-shape");
}
function instant(s:string){
  return typeof s==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s)&&
    Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
}
export function reconcileFilings(scope:FilingScope,events:readonly FilingEvent[],register:FilingRegister){
  const report=filingReport(scope,events);
  exactShape(register,"asOf,expected,links,office,year");
  const {office,year,asOf,expected,links}=register;
  if(!year||year!==scope.year||office!==scope.office||!instant(asOf)||report.events.some(e=>e.at>asOf)||
     !Array.isArray(expected)||expected.length>4096||!Array.isArray(links)||links.length>report.notices)
    throw Error("register-scope");
  const targets=new Map<string,FilingRegister["expected"][number]>();
  for(const row of expected){
    exactShape(row,"caseId,flow,followUp");
    const {caseId,flow,followUp}=row;
    if(typeof caseId!=="string"||!/^[a-z][a-z0-9-]{0,47}$/.test(caseId)||targets.has(caseId)||
       !services.includes(flow)||followUp!==null&&!instant(followUp))throw Error("register-case");
    targets.set(caseId,{caseId,flow,followUp});
  }
  const index=new Map(report.events.map(e=>[e.id,e]));
  const matched=new Map<string,FilingEvent>();
  for(const link of links){
    exactShape(link,"notice,record");
    const n=index.get(link.notice),r=index.get(link.record);
    if(!n||n.origin!=="notice"||!r||r.origin!=="record"||n.kind!==r.kind||n.flow!==r.flow||
       matched.has(n.id)||n.screen&&r.screen&&n.screen!==r.screen)throw Error("register-link");
    matched.set(n.id,r);
  }
  const current=new Map(report.cases.map(c=>[c.caseId,c]));
  const cases=Array.from(new Set([...targets.keys(),...current.keys()])).sort().map(caseId=>{
    const target=targets.get(caseId),actual=current.get(caseId);
    if(target&&actual&&target.flow!==actual.flow)throw Error("register-flow");
    const status=!target?"unlisted":!actual?"missing":actual.evidenceThrough==="incomplete"?"pending":"evidenced";
    const followUp=target?.followUp??null;
    return {caseId,flow:target?.flow??actual!.flow,status,kind:actual?.kind??null,
      attempt:actual?.attempt??null,head:actual?.head??null,revisions:actual?.revisions??0,followUp,
      // An internal review date is not a statutory deadline.
      due:status==="evidenced"||status==="unlisted"?"na":!followUp?"unknown":followUp<=asOf?"due":"future"};
  });
  const duplicateIds=new Set(report.possibleDuplicates);
  const notices=report.events.filter(n=>n.origin==="notice").map(n=>{
    const record=matched.get(n.id),attempt=record?.attempt??null,caseId=record?.caseId??null;
    return {notice:n.id,record:record?.id??null,attempt,caseId,
      revision:!caseId?"unlinked":current.get(caseId)?.attempt===attempt?"current":"prior",
      possibleDuplicate:duplicateIds.has(n.id)};
  });
  const count=(status:string)=>cases.filter(c=>c.status===status).length;
  return {scope:{office,year},asOf,cases,notices,totals:{expected:expected.length,evidenced:count("evidenced"),
    pending:count("pending"),missing:count("missing"),unlisted:count("unlisted"),due:cases.filter(c=>c.due==="due").length,
    notices:report.notices,unlinked:report.notices-matched.size,prior:notices.filter(n=>n.revision==="prior").length,
    possibleDuplicates:report.possibleDuplicates.length}};
}
