// Event history for local, scoped payroll work. No remote submission capability.
// A service screen can carry several independent filings and versions. It is never an attempt ID.
export const services=["adjustment","join","leave","annual","regular","ad-hoc"] as const;
export type FilingScope={office:string;year:number|null};
type Flow=typeof services[number];
export type Kind="request"|"reminder"|"submitted"|"corrected"|"reviewed"|"issued"|
  "received"|"error"|"returned"|"completed"|"document";
export type FilingEvent=FilingScope & {
  id:string;flow:Flow;screen:string|null;at:string;kind:Kind;origin:"notice"|"record";
  // Opaque host aliases. A record must independently identify both the case and attempt.
  caseId:string|null;attempt:string|null;previous:string|null;digest:string;
};

const adjustment=["request","reminder","submitted","corrected","reviewed","issued"];
const insurance=["received","error","returned","completed","document"];
const alias=(s:unknown)=>typeof s==="string"&&/^[a-z][a-z0-9-]{0,47}$/.test(s);
export function filingKey(scope:FilingScope){
  if(!alias(scope.office)||scope.year!==null&&(!Number.isInteger(scope.year)||scope.year<1900||scope.year>9999))
    throw Error("filing-scope");
  return "filings."+scope.office+"."+(scope.year??"unassigned");
}
const keys=["office","year","id","flow","screen","at","kind","origin","caseId","attempt","previous","digest"];
export function parseFiling(scope:FilingScope,input:FilingEvent):FilingEvent{
  filingKey(scope);
  if(!input||Object.keys(input).length!==keys.length||keys.some(k=>!Object.hasOwn(input,k))||
     input.year!==scope.year||input.office!==scope.office||!alias(input.id)||!services.includes(input.flow)||
     !(input.flow==="adjustment"?adjustment:insurance).includes(input.kind)||
     typeof input.digest!=="string"||!/^[0-9a-f]{64}$/.test(input.digest)||
     typeof input.at!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(input.at)||
     !Number.isFinite(Date.parse(input.at))||new Date(input.at).toISOString()!==input.at||
     [input.screen,input.caseId,input.attempt,input.previous].some(k=>k!==null&&!alias(k)))throw Error("filing-event");
  if(input.origin==="notice"){
    if(input.attempt||input.caseId||input.previous||input.kind==="document")throw Error("unverified-link");
  }else if(input.origin!=="record"||!input.year||!input.caseId||!input.attempt||
           input.kind==="request"||input.kind==="reminder")throw Error("missing-record");
  return Object.fromEntries(keys.map(k=>[k,input[k as keyof FilingEvent]])) as FilingEvent;
}

function transition(p:FilingEvent|undefined,e:FilingEvent){
  if(!p)return e.previous===null&&(e.flow==="adjustment"?e.kind==="submitted":["received","error"].includes(e.kind));
  if(p.id!==e.previous||p.flow!==e.flow||p.caseId!==e.caseId||p.at>e.at)return false;
  const same=p.attempt===e.attempt;
  if(e.flow==="adjustment"){
    if(!same)return e.kind==="corrected";
    return e.kind==="reviewed"&&["submitted","corrected"].includes(p.kind)||
      e.kind==="issued"&&p.kind==="reviewed";
  }
  if(!same)return ["error","returned"].includes(p.kind)&&["received","error"].includes(e.kind);
  return p.kind==="received"&&["error","returned","completed"].includes(e.kind)||
    p.kind==="completed"&&e.kind==="document";
}

// Deterministic reconstruction for out-of-order imports. Reject forks and missing predecessors.
// A completion notice does not evidence an official result file. A second attempt never
// inherits its predecessor's confirmation. Payment, tax and submission status aren't inferred.
export function filingReport(scope:FilingScope,source:readonly FilingEvent[]){
  const collection=filingKey(scope);
  if(!Array.isArray(source)||source.length>5000)throw Error("batch");
  const items=new Map<string,FilingEvent>();
  for(const input of source){
    const event=parseFiling(scope,input),known=items.get(event.id);
    if(known&&JSON.stringify(known)!==JSON.stringify(event))throw Error("event-collision");
    items.set(event.id,event);
  }
  const events=[...items.values()].sort((a,b)=>a.at<b.at?-1:a.at>b.at?1:a.id<b.id?-1:1);
  const screens=new Set<string>(),possibleDuplicates:string[]=[];
  const last=new Map<string,number>(),next=new Map<string,FilingEvent>(),roots:FilingEvent[]=[];
  const notices:FilingEvent[]=[];
  for(const e of events){
    if(e.origin==="notice"){
      notices.push(e);
      if(e.screen){
        const group=e.flow+"."+e.screen;
        screens.add(group);
        const bucket=group+"."+e.kind,prior=last.get(bucket);
        if(prior!==undefined&&Date.parse(e.at)-prior<=1000)possibleDuplicates.push(e.id);
        last.set(bucket,Date.parse(e.at));
      }
    }else if(e.previous===null)roots.push(e);
    else{
      if(next.has(e.previous))throw Error("fork");
      next.set(e.previous,e);
    }
  }
  const cases=[],seen=new Set<string>(),attempts=new Set<string>();
  let traversed=0;
  for(const root of roots){
    if(seen.has(root.caseId!))throw Error("duplicate-case");
    seen.add(root.caseId!);
    let head:FilingEvent|undefined,step:FilingEvent|undefined=root,revisions=0;
    while(step){
      if(!transition(head,step))throw Error("transition");
      if(head?.attempt!==step.attempt){
        if(attempts.has(step.attempt!))throw Error("reused-attempt");
        attempts.add(step.attempt!);revisions++;
      }
      traversed++;head=step;step=next.get(step.id);
    }
    const h=head!;
    cases.push({caseId:h.caseId!,flow:h.flow,attempt:h.attempt!,head:h.id,revisions,kind:h.kind,
      evidenceThrough:h.kind==="document"?"result-file":h.kind==="issued"?"certificate":"incomplete"});
  }
  if(traversed!==events.length-notices.length)throw Error("orphan-or-cycle");
  return {collection,events,notices:notices.length,unlinked:notices.filter(n=>!n.screen).length,
    noticeScreens:screens.size,possibleDuplicates,cases};
}
