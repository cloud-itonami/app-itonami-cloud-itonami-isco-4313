// In-process authenticated host. A caller cannot submit arbitrary salary rows.
// The graph must enforce its current head and the guard at durable commit.
import {computeValidationDigest as hash,assertGreenCrossSafe} from "./runtime.mts";
import {collection,refuse} from "./monthly-results.mts";
import {previewJournal,type Accounts,type Payslip} from "./payroll-journal.mts";
import type {PayrollGraph} from "./payroll-history.mts";
import type {attendanceBook} from "./attendance-book.mts";
import {readCorrection,checkTransition,type DeductionChange} from "./new-pay-correction.mts";
import {calculatePay,deductionLabels,type PayPlan} from "./new-pay.mts";

type Instruction={unit:string;number:string;accounts:Accounts;plan:PayPlan};
export type ReturnReason="attendance"|"terms"|"deductions";
const reasons:ReturnReason[]=["attendance","terms","deductions"];
type Operation="return"|"inspect"|"propose"|"approve"|"release";
type Grant={key:string;op:Operation;mode:"read"|"VALIDATE_ONLY"|"VALIDATE_AND_EXECUTE";
  attendance:string;instruction:string;subject:string;correctionSha?:string;validationDigest?:string;draft?:string};
type Actor={principal:string;member:string};
type Host={
  actor:Actor;
  // Trusted sources, rechecked on every action. A plan reference includes
  // the calendar, contract, six explicit deductions and ledger mapping.
  correction?:{
    read:()=>Uint8Array;
    authorize:(request:Readonly<Grant&Actor&{document:string;previous:string;correctionSha:string}>)=>boolean;
  };
  time:Pick<ReturnType<typeof attendanceBook>,"approvedForPay">;
  approvedInstruction:()=>Instruction;
  authorize:(grant:Readonly<Grant>)=>boolean;
  ledger:Pick<PayrollGraph,"rows"|"version">&{
    replace:(...args:[...Parameters<PayrollGraph["replace"]>,guard:()=>boolean])=>Promise<string>};
};
type Event={correction?:DeductionChange;op:"propose"|"approve"|"return";reason?:ReturnReason;parts?:Record<ReturnReason,string>;actor:Actor;subject:string;attendance:string;instruction:string;
  previous:string|null;gross:string;withheld:string;net:string};
const valid=(v:string)=>typeof v==="string"&&/^[a-z][a-z0-9-]{0,47}$/.test(v);
const pin=(v:string)=>typeof v==="string"&&/^[0-9a-f]{64}$/.test(v);
function separate(a:Actor,b:Actor){return a.principal!==b.principal&&a.member!==b.member;}
function row(scope:string,e:Event,index:number){
  const payload=JSON.stringify(e);
  assertGreenCrossSafe({payload});
  return {scope,localId:String(index).padStart(5,"0"),kind:"pay.proposal.v1",value:e.op,topic:hash({scope,e}),payload};
}
function audit(scope:string,ledger:Host["ledger"]){
  const records=ledger.rows().sort((a,b)=>a.localId.localeCompare(b.localId));
  let previous:string|null=null,last:Event|undefined;
  // Retain every unresolved reason across intervening proposals. A change
  // followed by a rollback does not address the original return.
  const rejected=new Map<ReturnReason,Set<string>>();
  function unresolved(input:Pick<Event,"parts">){
    return reasons.find(k=>rejected.has(k)&&(!input.parts||rejected.get(k)!.has(input.parts[k])));
  }
  for(const [i,r] of records.entries()){
    const e=JSON.parse(r.payload) as Event;
    const expected=row(scope,e,i);
    if(r.collection!==scope||Object.entries(expected).some(([k,v])=>r[k as keyof typeof r]!==v)||
       e.previous!==previous||!valid(e.actor.member)||!valid(e.actor.principal)||!pin(e.subject)||
       !pin(e.attendance)||!pin(e.instruction)||BigInt(e.gross)!==BigInt(e.net)+BigInt(e.withheld))refuse("pay-chain");
    if(e.parts!==undefined&&(!e.parts||!reasons.every(k=>pin(e.parts![k]))))refuse("pay-parts");
    if(e.op==="return"?!e.parts||!reasons.includes(e.reason!):"reason" in e)refuse("pay-reason");
    if(e.op==="approve"||e.op==="return"){
      if(!last||last.op!=="propose"||!separate(last.actor,e.actor)||
        JSON.stringify({...e,reason:undefined,parts:last.parts?e.parts:undefined,actor:last.actor,op:last.op,previous:last.previous})!==JSON.stringify(last))refuse("pay-review");
      if(e.op==="approve")rejected.clear();
      else{
        const k=e.reason!,values=rejected.get(k)??new Set<string>();
        values.add(e.parts![k]);rejected.set(k,values);
      }
    }else if(e.op!=="propose"||last?.subject===e.subject||unresolved(e))refuse("pay-chain");
    checkTransition(scope,last,previous,e);
    previous=r.topic;last=e;
  }
  return {records,previous,last,unresolved};
}
const mapping=["income-tax-withheld","health-insurance-withheld","care-insurance-withheld",
  "employees-pension-withheld","employment-insurance-withheld","resident-tax-withheld"];
export function newPayBook(host:Host){
  const {ledger,time,approvedInstruction,authorize,correction:register}=host;
  const read=register?.read,grant=register?.authorize;
  const actor={principal:host.actor.principal,member:host.actor.member};
  if(!valid(actor.member)||!valid(actor.principal))refuse("pay-actor");
  const source=()=>{
    const {approval:attendance,terms,sheet}=time.approvedForPay();
    const order=structuredClone(approvedInstruction());
    const {unit,plan,accounts,number}=order;
    const {office,contract,payDate}=terms,month=payDate.slice(0,7);
    const key=collection({office,month})+"."+contract+".generated";
    if(!valid(unit)||!pin(attendance)||key.length>96||typeof number!=="string"||!/^[1-9]\d{0,19}$/.test(number)||
      Object.keys(accounts).sort().join(",")!=="employmentInsurance,incomeTax,payable,residentTax,socialInsurance,wages"||
      Object.values(accounts).some(a=>typeof a!=="string"||!a||a.length>80||a!==a.trim()||/^[=+@-]|[\x00-\x1f]/.test(a))||
      new Set(Object.values(accounts).map(a=>a.normalize("NFKC").replace(/\s/g,""))).size!==6)refuse("pay-order");
    const {pay,audit:review,closed}=calculatePay({terms,sheet,plan});
    const {gross,withheld,net}=pay.result;
    const instruction=hash({order,terms});
    const correction=register?readCorrection(register.read(),plan):undefined;
    if(correction&&deductionLabels.some((k,i)=>plan.deductions[k]!==correction.lines[i].after))refuse("pay-correction");
    const proof=correction?{correction}:{};
    const subject=hash({key,instruction,attendance,pay,...proof});
    const parts={
      attendance:hash({days:sheet.days.map(d=>[d.day,d.paid,d.absent,
        d.segments.map(x=>[x.from,x.to,x.part,x.night])])}),
      terms:hash({basis:terms.basis,base:terms.base,calendar:terms.calendar,
        effective:[terms.validFrom,terms.validThrough],rates:Object.entries(terms.rates).sort(),
        leave:Object.entries(terms.leave).sort(),route:plan.route,
        register:plan.register.map(t=>[t.amount,t.base,t.basis,t.from,t.through,[...t.included].sort()])}),
      deductions:hash({values:deductionLabels.map(k=>plan.deductions[k])})
    };
    return {key,order,terms,sheet,month,pay,review,closed,summary:{subject,attendance,instruction,gross,withheld,net,parts,...proof}};
  };
  type Source=ReturnType<typeof source>;
  const bound=()=>host.ledger===ledger&&host.time===time&&host.approvedInstruction===approvedInstruction&&
    host.authorize===authorize&&host.correction===register&&register?.read===read&&register?.authorize===grant&&
    host.actor.principal===actor.principal&&host.actor.member===actor.member;
  function permit(s:Source,op:Operation,mode:Grant["mode"],validationDigest?:string,draft?:string){
    const {attendance,instruction,subject,correction}=s.summary;
    const request=Object.freeze({key:s.key,op,mode,attendance,instruction,subject,validationDigest,draft,correctionSha:correction?.sha256});
    if(!bound()||authorize(request)!==true||
      (correction&&register?.authorize(Object.freeze({...request,...actor,document:correction.document,
        previous:correction.previous,correctionSha:correction.sha256}))!==true)||
      !bound()||source().summary.subject!==subject)refuse("pay-access");
  }
  let pending:{s:Source;event:Event;head:string|null;digest:string}|undefined,busy=false;
  function overview(){
    if(busy)refuse("pay-busy");
    const s=source();permit(s,"inspect","read");
    const head=ledger.version(),{last,previous,unresolved}=audit(s.key,ledger);
    permit(s,"inspect","read");
    if(head!==ledger.version())refuse("pay-head");
    const reason=unresolved(s.summary);
    if(!reason)checkTransition(s.key,last,previous,s.summary);
    const state=!last?"ready":reason?"returned":
      last.subject!==s.summary.subject?"revised":last.op==="approve"?"approved":"pending";
    return {state,reason:reason??last?.reason??null,previous,subject:s.summary.subject,head} as const;
  }
  function validate(op:"propose"|"approve"|"return",reason?:ReturnReason){
    pending=undefined;
    if(busy||!["propose","approve","return"].includes(op))refuse("pay-busy");
    if(op==="return"?!reasons.includes(reason!):reason!==undefined)refuse("pay-reason");
    const s=source();permit(s,"inspect","read");
    const head=ledger.version(),{last,previous,records,unresolved}=audit(s.key,ledger);
    if(records.length>=500||head!==ledger.version())refuse("pay-head");
    if(op==="approve"||op==="return"){
      if(last?.op!=="propose"||!separate(last.actor,actor)||last.subject!==s.summary.subject)
        refuse("pay-review");
    }else if(last&&(last.subject===s.summary.subject||unresolved(s.summary)))refuse("pay-repeat");
    checkTransition(s.key,last,previous,s.summary);
    const event={op,actor,...s.summary,previous,...(reason?{reason}:{})};
    const digest=hash({key:s.key,head,event});
    permit(s,op,"VALIDATE_ONLY",digest);
    pending={s,event,head,digest};
    return {reason,previous,head,validationDigest:digest,executionMode:"VALIDATE_ONLY",...structuredClone(s.summary),
      result:structuredClone(s.pay.result),closed:structuredClone(s.closed)};
  }
  async function apply(intent:string){
    const p=pending;pending=undefined;
    if(busy||!p||p.digest!==intent)refuse("pay-intent");
    busy=true;
    try{
      const {s,event,head}=p;
      const guard=()=>{
        try{permit(s,event.op,"VALIDATE_AND_EXECUTE",intent);return ledger.version()===head;}
        catch{return false;}
      };
      const {records,previous}=audit(s.key,ledger);
      if(previous!==event.previous||!guard())refuse("pay-stale");
      const next=row(s.key,event,records.length);
      const entries=records.map(({collection,...r})=>r);
      const result=await ledger.replace(s.key,[...entries,next],head,guard);
      permit(s,"inspect","read");
      if(result!==ledger.version()||audit(s.key,ledger).previous!==next.topic)refuse("pay-readback");
      return {head:result,approval:next.topic,executionMode:"VALIDATE_AND_EXECUTE"};
    }finally{busy=false;}
  }
  function release(){
    if(busy)refuse("pay-busy");
    const s=source();permit(s,"inspect","read");
    const {last,previous}=audit(s.key,ledger);
    if(last?.op!=="approve"||last.subject!==s.summary.subject||!previous)refuse("pay-unapproved");
    checkTransition(s.key,last,previous,s.summary);
    const {plan,accounts,unit,number}=s.order,{office,contract,payDate}=s.terms;
    const {gross,net,withheld}=s.pay.result;
    const figure=(v:string,provenance="derived")=>({amount:Number(v),provenance});
    const amounts=deductionLabels.map(k=>plan.deductions[k]);
    const deductions=Object.fromEntries(mapping.map((k,i)=>[k,figure(amounts[i],"declared")]));
    const slip:Payslip={document_type:"payslip",employer_id:office,contract_id:contract,period:s.month,
      currency:"JPY",disposition:"commit",gross:figure(gross),deduction_total:figure(withheld),net:figure(net),deductions};
    const [income,health,care,pension,employment,resident]=amounts.map(Number);
    const values=[Number(gross),income,health+care+pension,employment,resident,Number(net)];
    const lines=[accounts.wages,accounts.incomeTax,accounts.socialInsurance,accounts.employmentInsurance,
      accounts.residentTax,accounts.payable].map((account,i)=>({account,side:i?"cr":"dr",currency:"JPY",amount:values[i]}))
      .filter(l=>l.amount!==0);
    const draft=previewJournal({office,month:s.month,contract,number,postingDate:payDate},accounts,slip,
      {op:"draft-entry","source-doc":contract,memo:"payroll "+s.month,lines},(_key,_contract,id)=>{
        permit(s,"release","read",previous,id);return audit(s.key,ledger).previous===previous;
      });
    const input={terms:s.terms,sheet:s.sheet,register:plan.register,pay:s.pay,attendance:s.summary.attendance,
      instruction:s.summary.instruction,approval:previous};
    return {packet:{unit,input,slip,draft},review:s.review};
  }
  return {validate,apply,release,overview};
}
