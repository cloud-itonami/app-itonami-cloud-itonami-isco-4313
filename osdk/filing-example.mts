import type {FilingEvent} from "./filing-history.mts";

// Synthetic evidence links. Never use this fixture as a host evidence resolver.
export function filingExample(hash:(s:string)=>string){
  const scope={office:"example-a",year:2026},events:FilingEvent[]=[];
  const sources=new Map<string,string>();
  function add(id:string,kind:FilingEvent["kind"],flow:FilingEvent["flow"],screen:string,
               caseId:string|null=null,attempt:string|null=null,previous:string|null=null){
    const at=new Date(Date.UTC(2026,0,1,10,0,events.length)).toISOString();
    const origin=caseId?"record":"notice";
    const body=JSON.stringify({id,kind,flow,screen,caseId,attempt,previous,at,origin,...scope});
    sources.set(id,body);
    events.push({...scope,id,kind,flow,screen,caseId,attempt,previous,at,origin,digest:hash(body)});
  }
  add("n1","submitted","adjustment","screen-a");
  add("n2","submitted","adjustment","screen-a");
  add("n3","completed","leave","screen-b");
  add("n4","returned","leave","screen-b");
  add("a1","submitted","adjustment","screen-a","annual-a","v1");
  add("a2","reviewed","adjustment","screen-a","annual-a","v1","a1");
  add("a3","corrected","adjustment","screen-a","annual-a","v2","a2");
  add("s1","received","leave","screen-b","retire-b","try-one");
  add("s2","returned","leave","screen-b","retire-b","try-one","s1");
  add("s3","received","leave","screen-b","retire-b","try-two","s2");
  add("s4","completed","leave","screen-b","retire-b","try-two","s3");
  add("s5","document","leave","screen-b","retire-b","try-two","s4");
  add("s6","error","leave","screen-b","retire-c","try-three");
  add("a4","reviewed","adjustment","screen-a","annual-a","v2","a3");
  add("a5","issued","adjustment","screen-a","annual-a","v2","a4");
  return {scope,events,sources};
}

// The follow-up instants and links are synthetic internal review inputs.
export function registerExample(count=15):import("./filing-reconcile.mts").FilingRegister{
  return {office:"example-a",year:2026,asOf:"2026-01-03T09:00:00.000Z",expected:[
    {caseId:"annual-a",flow:"adjustment",followUp:"2026-01-05T09:00:00.000Z"},
    {caseId:"retire-b",flow:"leave",followUp:null},
    {caseId:"start-d",flow:"join",followUp:"2026-01-02T09:00:00.000Z"}],
    links:[...(count>=5?[{notice:"n1",record:"a1"},{notice:"n2",record:"a1"}]:[]),
      ...(count>=11?[{notice:"n3",record:"s4"}]:[])]};
}
