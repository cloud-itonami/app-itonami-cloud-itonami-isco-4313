import { computeValidationDigest as digest } from "./runtime.mts";
import { refuse, type Result } from "./monthly-results.mts";
import type { PayrollGraph } from "./payroll-history.mts";
import { compareTime, timeClose, type Terms, type Submission } from "./attendance.mts";

const kind="attendance.approval.v1";
type Decision={action:"submit";sheet:Submission}|{action:"return"|"approve";subject:string};
type Event={actor:string;previous:string|null;decision:Decision;terms:Terms};
type Row=ReturnType<PayrollGraph["rows"]>[number];
type Permission=(scope:string,op:"inspect"|"export"|"calculate"|Decision["action"],validationDigest?:string)=>boolean;
const hash=(e:Event)=>digest({kind,event:e});
function validRef(s:string){if(typeof s!=="string"||!/^[a-z0-9][a-z0-9-]{0,47}$/.test(s))refuse("actor");}
export function attendanceKey(t:Terms) {
  validRef(t.office);validRef(t.contract);
  if(!/^[1-9]\d{3}-\d\d-\d\d$/.test(t.periodStart))refuse("date");
  const key="time."+t.office+"."+t.contract+"."+t.periodStart;
  if(key.length>96)refuse("key-size");
  return key;
}
function transition(prior:Event|undefined,event:Event) {
  validRef(event.actor);
  const d=event.decision;
  if(d.action==="submit"){
    if(prior?.decision.action==="submit")refuse("awaiting-review");
    if(Object.keys(d).length!==2)refuse("fields");
    timeClose(event.terms,d.sheet);
  }else{
    if((d.action!=="approve"&&d.action!=="return")||Object.keys(d).length!==2||
      prior?.decision.action!=="submit"||d.subject!==hash(prior))refuse("subject");
    if(event.actor===prior.actor)refuse("self-review");
  }
}
function record(key:string,index:number,e:Event):Row{
  const payload=JSON.stringify(e);
  if(payload.length>65536)refuse("size");
  return {collection:key,scope:key,kind,localId:String(index).padStart(6,"0"),topic:hash(e),value:e.decision.action,payload};
}
function audit(key:string,rows:Row[],terms:Terms) {
  const events:Event[]=[];
  let previous:string|null=null;
  const ordered=rows.toSorted((x,y)=>x.localId.localeCompare(y.localId,"en"));
  for(const [i,row] of ordered.entries()){
    const e:Event=JSON.parse(row.payload);
    if(e.previous!==previous||Object.keys(e).length!==4||digest({terms:e.terms})!==digest({terms}))refuse("chain");
    transition(events.at(-1),e);
    const expected=record(key,i,e);
    for(const k of Object.keys(expected) as (keyof Row)[])if(expected[k]!==row[k])refuse("chain");
    previous=row.topic;events.push(e);
  }
  return {ordered,events,previous};
}

// Trusted host supplies the authenticated actor, calendar, reviewed rates and a client
// restricted to this contract. Input documents cannot grant permissions.
export function attendanceBook(source:Terms,actor:string,client:PayrollGraph,allowed:Permission){
  validRef(actor);
  const terms=structuredClone(source),key=attendanceKey(terms);
  let busy=false;
  let pending:{event:Event;head:string|null;validationDigest:string}|undefined;
  function allow(op:Parameters<Permission>[1],receipt?:string) {
    if(allowed(key,op,receipt)!==true)refuse("access");
  }
  function state(){return audit(key,client.rows(),terms);}
  function current(){
    const {events,previous}=state();
    const last=events.at(-1),entry=events.at(-2);
    if(last?.decision.action!=="approve"||entry?.decision.action!=="submit")refuse("not-approved");
    return {approval:previous!,revision:events.length,closed:timeClose(terms,entry.decision.sheet)};
  }
  return {
    inspect(){
      allow("inspect");
      const s=state();
      return {latest:s.previous,count:s.events.length,status:s.events.at(-1)?.decision.action??"empty"};
    },
    validate(input:Decision){
      if(busy)refuse("busy");
      pending=undefined;
      const decision=structuredClone(input);
      allow("inspect");allow(decision.action);
      const head=client.version(),s=state();
      const event={actor,previous:s.previous,decision,terms};
      transition(s.events.at(-1),event);
      const row=record(key,s.events.length,event);
      const validationDigest=digest({key,head,topic:row.topic});
      pending={event,head,validationDigest};
      return {validationDigest,topic:row.topic,executionMode:"VALIDATE_ONLY" as const};
    },
    async apply(validationDigest:string){
      if(busy)refuse("busy");
      const p=pending??refuse("not-validated");
      pending=undefined;
      if(validationDigest!==p.validationDigest)refuse("digest");
      busy=true;
      try{
        allow("inspect");allow(p.event.decision.action,validationDigest);
        if(p.head!==client.version())refuse("stale");
        const s=state();
        if(s.previous!==p.event.previous)refuse("stale");
        transition(s.events.at(-1),p.event);
        const added=record(key,s.events.length,p.event);
        const records=[...s.ordered,added].map(({collection,...rest})=>rest);
        const head=await client.replace(key,records,p.head);
        if(head!==client.version()||state().previous!==added.topic)refuse("readback");
        return {head,topic:added.topic,executionMode:"VALIDATE_AND_EXECUTE" as const};
      }finally{busy=false;}
    },
    approvedForPay(){
      if(busy)refuse("busy");
      allow("inspect");
      const {events,previous}=state(),decision=events.at(-2)?.decision;
      if(!previous||events.at(-1)?.decision.action!=="approve"||decision?.action!=="submit")refuse("not-approved");
      allow("calculate",previous);
      return structuredClone({terms,sheet:decision.sheet,approval:previous});
    },
    export(pay?:{office:string;result:Result}){
      if(busy)refuse("busy");
      allow("export");
      const proof=current();
      const closed=proof.closed;
      const lines=[["契約参照","勤務開始","勤務終了","支給日","項目","分","金額","承認参照"],
        ...closed.lines.map(l=>[closed.contract,closed.periodStart,closed.periodEnd,closed.payDate,l.code,
          String(l.minutes),l.yen,proof.approval])];
      return {...proof,csv:lines.map(r=>r.join(",")).join("\r\n")+"\r\n",
        comparison:pay?compareTime(closed,pay.result,pay.office):null};
    }
  };
}
