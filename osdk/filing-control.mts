import {createHash} from "node:crypto";
import {assertGreenCrossSafe,computeValidationDigest} from "./runtime.mts";
import {filingKey,type FilingEvent,type FilingScope} from "./filing-history.mts";
import {filingBook,type FilingClient} from "./filing-book.mts";
import {reconcileFilings,type FilingRegister} from "./filing-reconcile.mts";

type History=ReturnType<typeof filingBook>;
type Grant={scope:Readonly<FilingScope>;op:"inspect"|"append"|"export";approval:string|null;validationDigest:string|null};
type Authority={
  // Host checks current company and employment scope, principal, operation and
  // exact approved revision independently of the client or imported graph.
  authorize:(request:Grant)=>string|null;
  notice:(event:Readonly<FilingEvent>)=>Uint8Array|null;
};
type Snapshot={revision:number;previous:string|null;history:string;register:FilingRegister};
const hash=(v:string|Uint8Array)=>createHash("sha256").update(v).digest("hex");
const kind="filing.control.v1";
export const registerKey=(scope:FilingScope)=>"review."+filingKey(scope);
const compare=(a:string,b:string)=>a<b?-1:a>b?1:0;
function normalize(r:FilingRegister){
  const {office,year,asOf}=r;
  return {office,year,asOf,
    expected:r.expected.map(({caseId,flow,followUp})=>({caseId,flow,followUp})).sort((a,b)=>compare(a.caseId,b.caseId)),
    links:r.links.map(({notice,record})=>({notice,record})).sort((a,b)=>compare(a.notice,b.notice))};
}
function encode(key:string,record:Snapshot){
  const payload=JSON.stringify(record);
  assertGreenCrossSafe({payload});
  if(payload.length>1_000_000)throw Error("register-size");
  const topic=hash(payload);
  return Array.from({length:Math.ceil(payload.length/48000)},(_,i)=>({
    localId:"r"+String(record.revision).padStart(5,"0")+"."+String(i).padStart(3,"0"),
    scope:key,kind,topic,value:String(record.revision),payload:payload.slice(i*48000,(i+1)*48000)}));
}
function readRegister(client:FilingClient,key:string){
  const saved=client.rows().sort((a,b)=>compare(a.localId,b.localId));
  const rows:ReturnType<typeof encode>=[];
  let latest:Snapshot|undefined,approval:string|null=null;
  for(let i=0;i<saved.length;){
    const start=i;
    while(i<saved.length&&saved[i].value===saved[start].value)i++;
    const pages=saved.slice(start,i);
    const snapshot=JSON.parse(pages.map(p=>p.payload).join("")) as Snapshot;
    if(snapshot.revision!==(latest?.revision??0)+1||snapshot.previous!==approval||
       registerKey(snapshot.register)!==key||latest&&snapshot.register.asOf<latest.register.asOf)throw Error("register-chain");
    const expected=encode(key,snapshot);
    if(expected.length!==pages.length||pages.some((p,j)=>p.collection!==key||
       (Object.keys(expected[j]) as (keyof typeof expected[number])[]).some(k=>p[k]!==expected[j][k])))throw Error("register-pages");
    latest=snapshot;approval=expected[0].topic;rows.push(...expected);
  }
  const result=client.sql("SELECT localId, topic, value, payload FROM UserRecord WHERE kind = 'filing.control.v1'");
  const index=new Map(rows.map(r=>[r.localId,r]));
  if(!result.basisCid||result.rows.some(r=>{
    const page=index.get(String(r.localId));index.delete(String(r.localId));
    return !page||r.topic!==page.topic||r.value!==page.value||r.payload!==page.payload;
  })||index.size)throw Error("register-sql");
  return {rows,approval,latest,basis:result.basisCid};
}

// Bind the history and review clients to separate collections in one graph.
// The durable store must compare heads and enforce the grant at commit.
export function reviewBook(input:FilingScope,history:History,client:FilingClient,host:Authority){
  const scope=Object.freeze({office:input.office,year:input.year}),key=registerKey(scope);
  let identity:string|undefined,busy=false,locked=false;
  function grant(op:Grant["op"],approval:string|null=null,validationDigest:string|null=null){
    const actor=locked?null:host.authorize({scope,op,approval,validationDigest});
    if(!actor||typeof actor!=="string"||!actor.trim()||identity&&actor!==identity){locked=true;throw Error("review-access");}
    identity=actor;
  }
  function read(){
    grant("inspect");
    const head=client.version(),saved=readRegister(client,key),source=history.export();
    if(source.report.collection!==filingKey(scope)||client.version()!==head)throw Error("review-scope");
    return {head,saved,source};
  }
  function resolve(data:ReturnType<typeof read>,register:FilingRegister){
    const result=reconcileFilings(scope,data.source.report.events,register);
    for(const event of data.source.report.events){
      if(event.origin!=="notice")continue;
      const original=host.notice(Object.freeze({...event}));
      if(!original?.length||hash(original)!==event.digest)throw Error("review-notice");
    }
    return result;
  }
  function output(source:ReturnType<History["export"]>,register:FilingRegister){
    const json=JSON.stringify({format:"filing.review.v1",scope,events:source.report.events,register});
    if(Buffer.byteLength(json)>2_000_000)throw Error("review-output-size");
    return json;
  }
  function prepare(register:FilingRegister){
    const data=read(),{head,saved,source}=data;
    const report=resolve(data,register),normalized=normalize(register),history=hash(source.json);
    output(source,normalized);
    const prior=saved.latest;
    if(prior&&normalized.asOf<prior.register.asOf)throw Error("review-time");
    const repeated=prior&&history===prior.history&&JSON.stringify(prior.register)===JSON.stringify(normalized);
    const snapshot=repeated?prior:{revision:(prior?.revision??0)+1,previous:saved.approval,history,register:normalized};
    const pages=encode(key,snapshot),approval=pages[0].topic;
    const rows=repeated?saved.rows:[...saved.rows,...pages];
    const validationDigest=computeValidationDigest({kind,key,head,approval});
    grant("inspect",approval);
    return {snapshot,head,rows,approval,validationDigest,report,added:!repeated};
  }
  let pending:ReturnType<typeof prepare>|undefined;
  return {
    lock(){pending=undefined;locked=true;},
    validate(input:FilingRegister){
      if(busy)throw Error("review-busy");
      pending=undefined;
      const p=prepare(structuredClone(input));
      pending=p;
      return {approval:p.approval,validationDigest:p.validationDigest,revision:p.snapshot.revision,
        added:p.added,totals:{...p.report.totals}};
    },
    async append(digest:string){
      if(busy)throw Error("review-busy");
      const p=pending;pending=undefined;
      if(!p||p.validationDigest!==digest)throw Error("review-validation");
      busy=true;
      try{
        const next=prepare(p.snapshot.register);
        if(next.head!==p.head||next.validationDigest!==digest)throw Error("review-stale");
        grant("append",p.approval,digest);
        const head=p.added?await client.replace(key,next.rows,p.head):p.head;
        grant("inspect",p.approval);
        if(client.version()!==head||readRegister(client,key).approval!==p.approval)throw Error("review-readback");
        return {head,approval:p.approval,added:p.added};
      }finally{busy=false;}
    },
    export(){
      if(busy)throw Error("review-busy");
      const data=read(),{saved,source}=data,{latest,approval}=saved;
      if(!latest||!approval||latest.history!==hash(source.json))throw Error("review-stale");
      grant("export",approval);
      const report=resolve(data,latest.register);
      const csv=(rows:(string|number|boolean|null)[][])=>rows.map(row=>row.map(v=>'"'+(v??"")+'"').join(",")).join("\r\n")+"\r\n";
      const cases=csv([["office","year","case","flow","status","kind","attempt","head","revisions","followUpUtc","due"],
        ...report.cases.map(c=>[scope.office,scope.year,c.caseId,c.flow,c.status,c.kind,c.attempt,c.head,c.revisions,c.followUp,c.due])]);
      const notices=csv([["office","year","notice","record","case","attempt","revision","possibleDuplicate"],
        ...report.notices.map(n=>[scope.office,scope.year,n.notice,n.record,n.caseId,n.attempt,n.revision,n.possibleDuplicate])]);
      const json=output(source,latest.register);
      grant("export",approval);
      if(client.version()!==data.head)throw Error("review-stale");
      return {revision:latest.revision,approval,historyBasis:source.basis,registerBasis:saved.basis,report,cases,notices,json};
    }
  };
}
