import {createHash} from "node:crypto";
import {computeValidationDigest,assertGreenCrossSafe} from "./runtime.mts";
import {filingKey,filingReport,type FilingEvent,type FilingScope} from "./filing-history.mts";

type Row={localId:string;scope:string;kind:string;topic:string;value:string;payload:string};
export type FilingClient={
  rows():Array<Row & {collection:string}>;
  sql(query:string):{basisCid:string;rows:Array<Record<string,unknown>>};
  replace(collection:string,input:Row[],expected:string|null):Promise<string>;
  version():string|null;
};
type Grant=(scope:Readonly<FilingScope>,op:"inspect"|"append"|"export",validationDigest?:string)=>boolean;
// An independent host register must bind each complete record, including office,
// document kind, case and predecessor, to the returned original. Never trust a file
// that was merely supplied alongside the event by the importing client.
type Resolve=(event:Readonly<FilingEvent>)=>Uint8Array|null;
const format="filing.history.v1";
export function filingBook(input:FilingScope,client:FilingClient,grant:Grant,resolve:Resolve){
  const scope=Object.freeze({office:input.office,year:input.year}),key=filingKey(scope);
  const right=(op:Parameters<Grant>[1],digest?:string)=>{
    if(grant(scope,op,digest)!==true)throw Error("access");
  };
  function prepare(events:FilingEvent[]){
    const report=filingReport(scope,events);
    const rows=report.events.map(e=>{
      const payload=JSON.stringify(e);
      assertGreenCrossSafe({payload});
      if(e.origin==="record"){
        const content=resolve(Object.freeze({...e}));
        if(!content?.byteLength||createHash("sha256").update(content).digest("hex")!==e.digest)
          throw Error("evidence");
      }
      return {localId:e.id,scope:key,kind:format,topic:e.flow,value:e.kind,payload};
    });
    return {report,rows};
  }
  function current(){
    const saved=client.rows();
    const state=prepare(saved.map(r=>JSON.parse(r.payload)));
    const index=new Map(state.rows.map(r=>[r.localId,r]));
    if(index.size!==saved.length||saved.some(r=>{
      const v=index.get(r.localId);
      return !v||r.collection!==key||r.kind!==format||r.scope!==key||r.topic!==v.topic||
        r.value!==v.value||r.payload!==v.payload;
    }))throw Error("invalid-history");
    return state;
  }
  let pending:{digest:string;head:string|null;events:FilingEvent[]}|undefined;
  let busy=false;
  return {
    validate(events:readonly FilingEvent[]){
      if(busy)throw Error("busy");
      pending=undefined;
      right("inspect");
      if(!Array.isArray(events)||!events.length||events.length>4096)throw Error("batch");
      const head=client.version(),before=current();
      const state=prepare([...before.report.events,...events]);
      if(state.rows.length>4096)throw Error("graph-limit");
      const digest=computeValidationDigest({format,key,head,rows:state.rows});
      pending={digest,head,events:state.report.events};
      return {validationDigest:digest,added:state.rows.length-before.rows.length,rows:state.rows.length};
    },
    async append(validationDigest:string){
      if(busy)throw Error("busy");
      busy=true;
      try{
        const batch=pending;pending=undefined;
        if(!batch||batch.digest!==validationDigest)throw Error("digest");
        right("inspect");right("append",validationDigest);
        if(batch.head!==client.version())throw Error("stale");
        const before=current(),{rows}=prepare(batch.events);
        if(computeValidationDigest({format,key,head:batch.head,rows})!==validationDigest)throw Error("changed");
        const existing=new Map(rows.map(r=>[r.localId,r.payload]));
        if(before.rows.some(r=>existing.get(r.localId)!==r.payload))throw Error("history-conflict");
        if(rows.length===before.rows.length)return {inserted:0,head:batch.head};
        right("append",validationDigest);
        const head=await client.replace(key,structuredClone(rows),batch.head);
        right("inspect");
        if(head!==client.version()||JSON.stringify(current().rows)!==JSON.stringify(rows))throw Error("readback");
        return {inserted:rows.length-before.rows.length,head};
      }finally{busy=false;}
    },
    export(){
      if(busy)throw Error("busy");
      right("inspect");right("export");
      const {rows,report}=current();
      const result=client.sql("SELECT localId, topic, value FROM UserRecord WHERE kind = 'filing.history.v1'");
      const byId=new Map(rows.map(r=>[r.localId,r]));
      if(!result.basisCid||rows.length!==result.rows.length||result.rows.some(r=>{
        const row=byId.get(String(r.localId));byId.delete(String(r.localId));
        return !row||row.topic!==r.topic||row.value!==r.value;
      })||byId.size)throw Error("sql-mismatch");
      const csv=[["id","office","year","flow","screen","at","kind","origin","case","attempt","previous","sha256"],
        ...report.events.map(e=>[e.id,e.office,e.year,e.flow,e.screen,e.at,e.kind,e.origin,e.caseId,e.attempt,e.previous,e.digest])]
        .map(row=>row.map(v=>'"'+(v??"")+'"').join(",")).join("\r\n")+"\r\n";
      right("export");
      return {report,basis:result.basisCid,csv,json:JSON.stringify({format,scope,events:report.events})};
    },
  };
}
