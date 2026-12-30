import { compareTerms, observePay, type Term } from "./pay-terms.mts";
import { computeValidationDigest } from "./runtime.mts";
import { collection, readResults, refuse, standard, type Control, type File, type Layout,
  type Period, type Result } from "./monthly-results.mts";

type RecordInput = { localId:string; scope:string; kind:string; topic:string; value:string; payload:string };
// Structural subset of @itonami/series-app/user-graph. Bind only a collection-scoped host client.
// Its replace action validates then executes each UserRecord and commits a single sealed revision.
export type PayrollGraph = {
  rows(): (RecordInput & {collection:string})[];
  version(): string | null;
  replace(collection:string, items:RecordInput[], expected:string|null): Promise<string>;
};
type Access = (period: Period, op: "inspect"|"record"|"ledger"|"compare", digest?:string) => boolean;
const kind = "payroll.history.v1";

function asCsv(rows:string[][]) {
  return rows.map(row=>row.map(v=>'"'+v.replaceAll('"','""')+'"').join(",")).join("\r\n")+"\r\n";
}

function prepare(scope:Period, layout:Layout, controls:readonly Control[], file:File) {
  const key = collection(scope);
  const results = readResults(scope,layout,controls,file);
  const digest = computeValidationDigest({kind,key,layout,results});
  const entries = results.map(r=>({localId:r.contract,scope:key,kind,topic:digest,
    value:r.allocation,payload:JSON.stringify(r)}));
  return {entries,digest,results};
}
function compareExisting(client:PayrollGraph,key:string,entries:RecordInput[]) {
  const records = client.rows();
  if (!records.length) return false;
  const indexed = new Map(records.map(r=>[r.localId,r]));
  if (records.length!==entries.length || indexed.size!==entries.length || entries.some(e=>{
    const r=indexed.get(e.localId);
    return !r || r.collection!==key || r.scope!==key || r.kind!==kind || r.topic!==e.topic ||
      r.value!==e.value || r.payload!==e.payload;
  })) refuse("revision-conflict");
  return true;
}

function comparisonFile(results:Result[],controls:readonly Control[]) {
  // Feed payroll.mf.import with contract aliases, never a personal name. Avoid silent truncation
  // of unsupported components and avoid JS loss of precision in the downstream CLJK engine.
  const registered=new Map(controls.map(c=>[c.contract,c.employeeNumber]));
  const rows=[["従業員番号","氏名","支給年月","総支給額",...standard,"控除合計","差引支給額"]];
  for(const r of results) {
    const number=registered.get(r.contract) ?? refuse("number");
    if(!/^[A-Za-z0-9][A-Za-z0-9_-]{0,40}$/u.test(number) || r.allocation!=="matched") refuse("comparison-held");
    const deductions=new Map(r.populated.filter(p=>p.side==="deduction").map(p=>[p.column,p.yen]));
    if(deductions.size!==standard.length || !standard.every(k=>deductions.has(k))
       || r.populated.some(p=>p.yen.startsWith("-"))) refuse("comparison-unsupported");
    rows.push([number,r.contract,r.date.slice(0,7),r.gross,...standard.map(k=>deductions.get(k)!),r.withheld,r.net]);
  }
  return asCsv(rows);
}

/** Host-only. One scoped employee roster for one pay month. No secrets or raw source in receipts.
 * Revalidating after restore requires the independently held controls and original source.
 * Conflicting evidence never replaces an existing period. */
export function monthlyHistory(input:Period,layout:Layout,controls:readonly Control[],
                               client:PayrollGraph,authorize:Access) {
  const scope=Object.freeze({office:input.office,month:input.month});
  const key=collection(scope);
  const schema=structuredClone(layout), roster=structuredClone(controls);
  let pending:ReturnType<typeof prepare>|undefined;
  let head:string|null=null;
  let busy=false;
  function allow(op:Parameters<Access>[1],digest?:string) {
    if(authorize(scope,op,digest)!==true) refuse("access");
  }
  function recorded(op:"ledger"|"compare") {
    if(busy) refuse("busy");
    busy=true;
    try {
      const batch = pending ?? refuse("not-validated");
      allow(op,batch.digest);
      if(!compareExisting(client,key,batch.entries)) refuse("not-recorded");
      return batch;
    } finally {busy=false;}
  }
  return {
    validate(file:File) {
      if(busy) refuse("busy");
      busy=true;
      try {
        pending=undefined;
        allow("inspect");
        const batch=prepare(scope,schema,roster,file);
        head=client.version();
        const existing=compareExisting(client,key,batch.entries);
        pending=batch;
        return {scope,digest:batch.digest,existing,rows:batch.results.length,
          review:batch.results.filter(r=>r.allocation!=="matched").length};
      } finally {busy=false;}
    },
    async record(digest:string) {
      if(busy) refuse("busy");
      busy=true;
      try {
        const batch=pending ?? refuse("not-validated");
        if(digest!==batch.digest) refuse("digest");
        allow("record",digest);
        if(compareExisting(client,key,batch.entries)) return {inserted:false,head:client.version()};
        if(head!==client.version()) refuse("stale");
        const next=await client.replace(key,structuredClone(batch.entries),head);
        if(next!==client.version() || !compareExisting(client,key,batch.entries)) refuse("readback");
        return {inserted:true,head:next};
      } finally {busy=false;}
    },
    ledger() {
      const batch=recorded("ledger");
      const csv=asCsv([["支給日","契約参照","支給合計","控除合計","差引支給合計","現金支給額","振込支給額合計","現物支給額","支給方法の照合"],
        ...batch.results.map(r=>[r.date,r.contract,r.gross,r.withheld,r.net,r.cash??"",r.bank??"",r.inKind??"",r.allocation])]);
      return {csv,json:JSON.stringify({kind,scope,digest:batch.digest,statutoryForm:false,rows:batch.results})};
    },
    /** Read-only. Payroll comparison access never grants access to the evidence register.
     * Supply actual service periods separately, never infer them from payday. */
    reviewTerms(register:Term[],periods:ReadonlyMap<string,{from:string;through:string}>,
                grant:Parameters<typeof compareTerms>[3]) {
      const batch=recorded("compare");
      const observations=batch.results.map(r=>observePay(scope.office,r,periods.get(r.contract)??null));
      return compareTerms(scope.office,observations,register,grant);
    },
    comparisonCsv() {
      return comparisonFile(recorded("compare").results,roster);
    },
  };
}
