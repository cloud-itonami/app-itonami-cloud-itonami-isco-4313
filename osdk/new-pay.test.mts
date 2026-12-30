import {payWorkAssignment} from "./new-pay-assignment.mts";
import {computeValidationDigest as hash} from "./runtime.mts";
import {strict as assert} from "node:assert";
import test from "node:test";
import {attendanceBook} from "./attendance-book.mts";
import {newPayBook} from "./new-pay-book.mts";
import {calculatePay} from "./new-pay.mts";
import {payExample,sampleChart} from "./new-pay-example.mts";

type Host=Parameters<typeof newPayBook>[0];
function storage(){
  let head:string|null=null,rows:ReturnType<Host["ledger"]["rows"]>=[];
  let before=()=>{};
  return {rows:()=>structuredClone(rows),version:()=>head,intercept(f:()=>void){before=f;},
    async replace(collection:string,items:Parameters<Host["ledger"]["replace"]>[1],expected:string|null,guard=()=>true){
      before();assert(guard(),"revoked");assert.equal(head,expected);
      rows=items.map(item=>({...item,collection}));return head="v"+rows.length;
    }};
}
test("derives an unpaid proposal from a schedule without final payroll results",()=>{
  const a=payExample(),first=calculatePay(a);
  assert.deepEqual([first.pay.result.gross,first.pay.result.net,first.closed.totals.worked],["294400","236400",9960]);
  a.sheet.days[20].segments=[{part:"holiday",from:0,to:60,night:true}];
  assert.equal(calculatePay(a).pay.result.gross,"297280");
  const hourly=payExample(true),h=calculatePay(hourly);
  assert.deepEqual([h.pay.result.gross,h.pay.result.net,h.closed.totals.paid,h.closed.leave],["254400","196400",480,480]);
  hourly.sheet.days[19].paid=0;hourly.sheet.days[19].absent=480;
  assert.equal(calculatePay(hourly).pay.result.gross,"242400");
  const normal=payExample();normal.plan.register=[];normal.plan.route="cash";
  normal.sheet.days[19].segments=[];normal.sheet.days[19].absent=480;
  assert.equal(calculatePay(normal).pay.result.cash,"222000");
});
test("missing or mismatched terms, unresolved cents, blank deductions and nonpositive net cannot be released",()=>{
  const change=(f:(x:ReturnType<typeof payExample>)=>void)=>{const x=payExample();f(x);assert.throws(()=>calculatePay(x));};
  change(x=>x.plan.register[0].status="draft");change(x=>x.plan.register[0].through="2026-07-30");
  change(x=>x.plan.contract="other");change(x=>x.plan.payDate="2026-08-26");
  change(x=>x.terms.validFrom="2026-07-02");change(x=>x.plan.deductions.所得税="");
  change(x=>x.plan.deductions.住民税="300000");change(x=>x.terms.rates.overtime=null);
  change(x=>{x.sheet.days[0].segments[3].to--;x.terms.rates.overtime="2300";});
  const sample=payExample();sample.plan.deductions.所得税="0";assert.equal(calculatePay(sample).pay.result.net,"242400");
});
async function fixture(contract="c1"){
  const x=payExample(),timeLedger=storage(),ledger=storage();
  x.terms.contract=x.sheet.contract=x.plan.contract=contract;
  for(const row of x.plan.register)row.contract=contract;
  let allowed=true,calc=true;
  const time=(actor:string)=>attendanceBook(x.terms,actor,timeLedger,(_k,op)=>op!=="calculate"||calc);
  const maker=time("worker"),manager=time("manager");
  const submit=async()=>{
    const receipt=maker.validate({action:"submit",sheet:x.sheet});
    await maker.apply(receipt.validationDigest);
    return receipt.topic;
  };
  const approve=async(subject:string)=>manager.apply(manager.validate({action:"approve",subject}).validationDigest);
  const pay=(principal:string,member=principal,correction?:Host["correction"])=>newPayBook({correction,actor:{principal,member},ledger,time:time(principal),
    approvedInstruction:()=>({unit:"unit-1",accounts:sampleChart,number:"1",plan:x.plan}),
    authorize:q=>allowed&&(q.op==="inspect"||q.op==="release"||q.mode==="VALIDATE_ONLY"||!!q.validationDigest)});
  return {x,ledger,submit,approve,pay,time,revoke(){allowed=false;},noTime(){calc=false;}};
}
test("approval is separate, stale proposals fail, the approved slip reconciles to an unposted journal",async()=>{
  const f=await fixture(),a=f.pay("maker"),b=f.pay("reviewer");
  const subject=await f.submit();
  assert.throws(()=>a.validate("propose"),/not-approved/);await f.approve(subject);
  const old=a.validate("propose");f.x.plan.deductions.所得税="6001";
  await assert.rejects(a.apply(old.validationDigest),/pay-stale/);
  const proposal=a.validate("propose");await a.apply(proposal.validationDigest);
  assert.throws(()=>a.release(),/unapproved/);assert.throws(()=>a.validate("approve"),/pay-review/);
  assert.throws(()=>f.pay("maker","alt").validate("approve"),/pay-review/);
  assert.throws(()=>f.pay("alt","maker").validate("approve"),/pay-review/);
  const plan=b.validate("approve");await b.apply(plan.validationDigest);
  await assert.rejects(b.apply(plan.validationDigest),/pay-intent/);
  const {packet}=b.release();
  assert.equal(packet.slip.net.amount,236399);
  assert.equal(packet.draft.state,"draft");assert.match(packet.draft.csv,/236399/);
  assert.throws(()=>a.validate("propose"),/pay-repeat/);
  const correction=await f.submit();assert.throws(()=>b.release(),/not-approved/);
  await f.approve(correction);assert.throws(()=>b.release(),/unapproved/);
  await a.apply(a.validate("propose").validationDigest);await b.apply(b.validate("approve").validationDigest);
  assert.notEqual(b.release().packet.input.approval,packet.input.approval);
  f.noTime();assert.throws(()=>b.release(),/access/);
});
test("rechecks grants at the durable write and rejects a late second author",async()=>{
  const f=await fixture(),a=f.pay("maker"),b=f.pay("other");
  await f.approve(await f.submit());
  const one=a.validate("propose"),two=b.validate("propose");
  await a.apply(one.validationDigest);
  await assert.rejects(b.apply(two.validationDigest),/stale/);
  f.ledger.intercept(f.revoke);
  await assert.rejects(b.apply(b.validate("approve").validationDigest),/revoked/);
  assert.equal(f.ledger.rows().length,1);
});

test("directory pins the operator, contract, instruction and attendance through commit and exposes no release",async()=>{
  const f=await fixture();await f.approve(await f.submit());
  const time=f.time("maker"),actor={principal:"p-maker",member:"m-maker"};
  const order={unit:"unit-1",accounts:sampleChart,number:"1",plan:f.x.plan};
  const {terms,approval}=time.approvedForPay();
  const h:Host={time,ledger:f.ledger,actor,approvedInstruction:()=>order,authorize:q=>q.op!=="release"};
  const binding={...actor,owner:terms.office,ledger:"books",contract:terms.contract,payDate:terms.payDate,
    attendance:approval,instruction:hash({order,terms}),revision:"f".repeat(64),journalPin:"a".repeat(64),
    action:"propose" as const,expiresAt:Date.now()+60000};
  let issued:typeof binding|null=binding;
  const issue=()=>payWorkAssignment(h,()=>issued);
  const desk=issue()!;
  assert.throws(()=>desk.open({...actor,member:"other"},()=>true));
  const view=desk.open(actor,()=>true);
  assert(!("release" in view));
  assert.throws(()=>desk.open(actor,()=>false).validate("propose"));
  const plan=view.validate("propose");
  f.ledger.intercept(()=>{issued=null;});
  await assert.rejects(view.apply(plan.validationDigest));
  assert.equal(f.ledger.rows().length,0);
  issued={...binding};
  assert(!desk.active(binding));
  const next=issue()!;
  order.plan.deductions.所得税="6001";
  assert(!next.active(binding));assert.equal(issue(),null);
  order.plan.deductions.所得税="6000";
  const fresh=issue()!;
  await f.submit();assert(!fresh.active(binding));assert.equal(issue(),null);
});

import {monthlyPayWork,type MonthlyAssignment} from "./new-pay-month.mts";
import type {PayAssignment} from "./new-pay-assignment.mts";

test("returns require an independent reviewer, explicit reason, and a change to the returned inputs",async()=>{
  const f=await fixture(),maker=f.pay("maker"),reviewer=f.pay("reviewer");
  await f.approve(await f.submit());
  await maker.apply(maker.validate("propose").validationDigest);
  assert.equal(reviewer.overview().state,"pending");
  assert.throws(()=>maker.validate("return","terms"),/pay-review/);
  assert.throws(()=>reviewer.validate("return"),/pay-reason/);
  assert.throws(()=>reviewer.validate("approve","terms"),/pay-reason/);
  const pending=reviewer.validate("approve");
  const other=f.pay("second");
  await other.apply(other.validate("return","deductions").validationDigest);
  await assert.rejects(reviewer.apply(pending.validationDigest),/pay-stale/);
  assert.throws(()=>reviewer.release(),/unapproved/);
  assert.throws(()=>reviewer.validate("approve"),/pay-review/);
  f.x.plan.revision="just-a-label";
  assert.equal(maker.overview().state,"returned");
  assert.throws(()=>maker.validate("propose"),/pay-repeat/);
  const bytes=correctionBytes(form(f));
  const evidence={read:()=>bytes,authorize:()=>true};
  const amended=f.pay("maker","maker",evidence),check=f.pay("reviewer","reviewer",evidence);
  f.x.plan=correctedPlan(f.x.plan,bytes).plan;
  assert.equal(amended.overview().state,"revised");
  await amended.apply(amended.validate("propose").validationDigest);
  f.x.plan.deductions.所得税="6000";
  assert.equal(maker.overview().reason,"deductions");
  assert.throws(()=>maker.validate("propose"),/pay-repeat/);
  f.x.plan.deductions.所得税="6100";
  await check.apply(check.validate("approve").validationDigest);
  assert.equal(check.overview().state,"approved");
  assert.equal(check.release().packet.slip.net.amount,236300);
  assert.deepEqual(f.ledger.rows().map(e=>e.value),["propose","return","propose","approve"]);
});

async function monthFixture(){
  const list=await Promise.all([fixture("c0"),fixture("c1")]);
  const hosts=new Map<string,Host>();
  const set={member:"maker",principal:"principal-a",owner:"test-pay",ledger:"books",
    revision:"e".repeat(64),journalPin:"a".repeat(64),action:"propose" as const};
  const entries:{unit:string;assignment:PayAssignment}[]=[];
  for(const [index,f] of list.entries()){
    const unit="unit-"+index,contract="c"+index;
    const {terms,plan}=f.x;
    await f.approve(await f.submit());
    const time=f.time("maker"),order={unit,number:String(index+1),accounts:sampleChart,plan};
    hosts.set(unit,{actor:{member:set.member,principal:set.principal},ledger:f.ledger,time,approvedInstruction:()=>order,authorize:()=>true});
    entries.push({unit,assignment:{...set,contract,payDate:terms.payDate,attendance:time.approvedForPay().approval,
      instruction:hash({order,terms}),expiresAt:Date.now()+60000}});
  }
  const roster:MonthlyAssignment={...set,month:"2026-08",entries};
  const issue=(current=roster)=>monthlyPayWork(hosts,()=>current);
  return {hosts,roster,list,issue};
}

test("monthly roster requires exact coverage and one owner, operator, period and role",async()=>{
  const {hosts,roster,issue}=await monthFixture();
  const [a,b]=roster.entries;
  assert.deepEqual(issue()!.read().map(x=>x.state),["ready","ready"]);
  assert.equal(issue({...roster,entries:[a]}),null);
  assert.equal(issue({...roster,entries:[a,a]}),null);
  for(const delta of [{contract:a.assignment.contract},{owner:"other"},{principal:"other"},{member:"other"},
    {payDate:"2026-09-25"},{action:"approve" as const},{expiresAt:0},{instruction:"b".repeat(64)}])
    assert.equal(issue({...roster,entries:[a,{...b,assignment:{...b.assignment,...delta}}]}),null);
  const live=issue()!;
  hosts.delete(b.unit);
  assert(!live.valid());assert.throws(()=>live.read());assert.equal(issue(),null);
});
test("revoking another assignment during commit invalidates a retained monthly handle",async()=>{
  const {hosts,issue,list}=await monthFixture();
  const work=issue()!.rows[0].work;
  const session=work.open(work.binding,()=>true);
  const proposal=session.validate("propose");
  list[0].ledger.intercept(()=>{hosts.delete("unit-1");});
  await assert.rejects(session.apply(proposal.validationDigest));
  assert.equal(list[0].ledger.rows().length,0);
});

test("renewing the time approval alone cannot resolve a returned shift",async()=>{
  const f=await fixture(),maker=f.pay("maker"),checker=f.pay("reviewer");
  await f.approve(await f.submit());
  await maker.apply(maker.validate("propose").validationDigest);
  await checker.apply(checker.validate("return","attendance").validationDigest);
  await f.approve(await f.submit());
  assert.throws(()=>maker.validate("propose"),/pay-repeat/);
  f.x.sheet.days[0].segments.pop();
  await f.approve(await f.submit());
  await maker.apply(maker.validate("propose").validationDigest);
  await checker.apply(checker.validate("approve").validationDigest);
  assert.equal(checker.release().packet.slip.gross.amount,292000);
});
test("reordering properties or relabeling the source cannot resolve a pay terms return",async()=>{
  const f=await fixture(),maker=f.pay("maker"),checker=f.pay("reviewer");
  await f.approve(await f.submit());
  await maker.apply(maker.validate("propose").validationDigest);
  await checker.apply(checker.validate("return","terms").validationDigest);
  f.x.plan.register=[Object.fromEntries(Object.entries(f.x.plan.register[0]).reverse()) as typeof f.x.plan.register[number]];
  f.x.plan.register[0].document="another-copy";
  assert.throws(()=>maker.validate("propose"),/pay-repeat/);
  f.x.plan.register[0].amount="15000";
  await maker.apply(maker.validate("propose").validationDigest);
  await checker.apply(checker.validate("approve").validationDigest);
  assert.equal(checker.release().packet.slip.gross.amount,295000);
});

import {deductionLabels} from "./new-pay.mts";
import {correctedPlan,correctionBytes,readCorrection} from "./new-pay-correction.mts";

function form(f:Awaited<ReturnType<typeof fixture>>,income="6100",resident="8200"){
  const {office,contract,payDate,deductions}=f.x.plan;
  return {office,contract,payDate,document:"amendment-a",previous:f.ledger.rows().at(-1)!.topic,
    lines:deductionLabels.map(column=>({column,before:deductions[column],
      after:column==="所得税"?income:column==="住民税"?resident:deductions[column]}))};
}
async function returned(){
  const f=await fixture(),a=f.pay("maker"),b=f.pay("checker");
  await f.approve(await f.submit());await a.apply(a.validate("propose").validationDigest);
  await b.apply(b.validate("return","deductions").validationDigest);
  return f;
}

test("require exact company, contract, date, prior amounts and one canonical row per deduction",async()=>{
  const f=await returned(),entry=form(f),bytes=correctionBytes(entry);
  const {plan}=f.x;
  for(const field of ["contract","office","payDate"]){
    assert.throws(()=>readCorrection(bytes,{...plan,[field]:"other"}));
  }
  for(const line of [{before:"6001"},{after:"6,100"},{after:""},{after:"06000"},{after:"-1"},{after:"=10"}]){
    assert.throws(()=>correctedPlan(plan,correctionBytes({...entry,lines:entry.lines.map((r,i)=>i?r:{...r,...line})})));
  }
  assert.throws(()=>correctionBytes(form(f,"6000")));
  assert.deepEqual(readCorrection(Buffer.from(bytes),plan),readCorrection(bytes,plan));
  assert.throws(()=>readCorrection(new Int8Array(bytes) as unknown as Uint8Array,plan));
  const data=new TextDecoder().decode(bytes),lines=data.split("\n");
  for(const bad of [data+"\n",data.replace("所得税","住民税"),data.replace("6100","6.1e3"),data.replace("厚生年金保険料",""),
    data.replace("c1","c2"),data.replace("訂正元",""),data.replace(lines[3],lines[2]),data.replace(lines[4],"")])
    assert.throws(()=>readCorrection(new TextEncoder().encode(bad),plan));
  assert.throws(()=>readCorrection(new Uint8Array(5000),plan));
});
test("re-entering a changed deduction needs its own register and a matching returned ledger record",async()=>{
  const f=await returned(),change=form(f),raw=correctionBytes(change);
  f.x.plan=correctedPlan(f.x.plan,raw).plan;
  assert.throws(()=>f.pay("maker").validate("propose"),/pay-correction/);
  for(const entry of [{...change,previous:"0".repeat(64)},
    {...change,lines:change.lines.map((r,i)=>i?r:{...r,before:"6001"})},
    {...change,lines:change.lines.map((r,i)=>i?r:{...r,after:"6200"})}]){
    const a=f.pay("maker","maker",{read:()=>correctionBytes(entry),authorize:()=>true});
    assert.throws(()=>a.validate("propose"),/pay-correction/);
  }
  assert.equal(f.ledger.rows().length,2);
});
test("deduction authority is separate and still required at the final guarded replace",async()=>{
  const f=await returned(),entry=form(f);
  let bytes=correctionBytes(entry),live=false;
  const {plan,sha256}=correctedPlan(f.x.plan,bytes);f.x.plan=plan;
  const desk=f.pay("maker","maker",{read:()=>bytes,authorize:q=>live&&q.member==="maker"&&q.principal==="maker"&&
    q.previous===entry.previous&&q.document===entry.document&&q.correctionSha===sha256});
  assert.throws(()=>desk.validate("propose"),/pay-access/);live=true;
  const first=desk.validate("propose");
  bytes=correctionBytes({...entry,document:"other"});
  await assert.rejects(desk.apply(first.validationDigest),/pay-stale/);
  bytes=correctionBytes(entry);
  const second=desk.validate("propose");
  f.ledger.intercept(()=>{live=false;});
  await assert.rejects(desk.apply(second.validationDigest),/revoked/);
  assert.equal(f.ledger.rows().length,2);
});
test("even offsetting corrections require both approvals and replay of the same register at release",async()=>{
  const f=await returned(),entry=form(f,"6200","8000"),bytes=correctionBytes(entry);
  const correction={read:()=>bytes,authorize:()=>true};
  f.x.plan=correctedPlan(f.x.plan,bytes).plan;
  const a=f.pay("maker","maker",correction),b=f.pay("checker","checker",correction);
  const amendment=a.validate("propose");
  assert.equal(amendment.withheld,"58000");
  await a.apply(amendment.validationDigest);
  assert.throws(()=>a.validate("approve"));assert.throws(()=>f.pay("checker").validate("approve"));
  const approval=b.validate("approve");assert.deepEqual(approval.correction,amendment.correction);
  await b.apply(approval.validationDigest);
  assert.equal(b.release().packet.slip.net.amount,236400);
  assert.throws(()=>f.pay("auditor").release());
  assert.throws(()=>f.pay("auditor","auditor",{read:()=>bytes,authorize:q=>q.op!=="release"}).release());
  assert.throws(()=>f.pay("auditor","auditor",{read:()=>correctionBytes({...entry,document:"other"}),authorize:()=>true}).release());
});
test("the directory pins the exact register across a refreshed assignment",async()=>{
  const f=await returned(),entry=form(f);let bytes=correctionBytes(entry);
  const {plan,sha256}=correctedPlan(f.x.plan,bytes);
  const time=f.time("maker"),order={unit:"unit-1",number:"1",accounts:sampleChart,plan};
  const {approval:attendance,terms}=time.approvedForPay();
  const actor={principal:"maker",member:"maker"};
  const host={time,actor,ledger:f.ledger,approvedInstruction:()=>order,authorize:()=>true,
    correction:{read:()=>bytes,authorize:()=>true}};
  const b={...actor,owner:terms.office,contract:terms.contract,payDate:terms.payDate,attendance,ledger:"books",
    instruction:hash({order,terms}),action:"propose" as const,expiresAt:Date.now()+60000,
    revision:"e".repeat(64),journalPin:"a".repeat(64),correctionSha:sha256};
  assert.equal(payWorkAssignment(host,()=>({...b,correctionSha:undefined})),null);
  assert.equal(payWorkAssignment({...host,correction:undefined},()=>b),null);
  const slot=payWorkAssignment(host,()=>b)!;
  assert.equal(slot.overview().state,"revised");
  const session=slot.open(actor,()=>true),p=session.validate("propose");
  bytes=correctionBytes({...entry,document:"another"});
  assert(!slot.active(b));await assert.rejects(session.apply(p.validationDigest));
});

test("legacy proposals without a per-item digest can be reviewed unchanged, never used as an unknown correction baseline",async()=>{
  const f=await fixture(),maker=f.pay("maker"),checker=f.pay("checker");
  await f.approve(await f.submit());
  await maker.apply(maker.validate("propose").validationDigest);
  const [{collection,...r}]=f.ledger.rows(),e=JSON.parse(r.payload);
  delete e.parts;
  await f.ledger.replace(collection,[{...r,payload:JSON.stringify(e),topic:hash({scope:collection,e})}],f.ledger.version());
  f.x.plan.deductions.所得税="6100";f.x.plan.deductions.住民税="8100";
  assert.throws(()=>maker.validate("propose"),/pay-correction/);
  f.x.plan.deductions.所得税="6000";f.x.plan.deductions.住民税="8200";
  await checker.apply(checker.validate("approve").validationDigest);
  assert.equal(checker.release().packet.slip.net.amount,236400);
});
test("a second amendment is tied to the latest approval, including the prior revised amounts",async()=>{
  const f=await returned();
  for(const value of ["6100","6200"]){
    const file=correctionBytes(form(f,value));
    const correction={read:()=>file,authorize:()=>true};
    f.x.plan=correctedPlan(f.x.plan,file).plan;
    const a=f.pay("maker","maker",correction),b=f.pay("checker","checker",correction);
    await a.apply(a.validate("propose").validationDigest);
    await b.apply(b.validate("approve").validationDigest);
    assert.equal(b.release().packet.slip.net.amount,242400-Number(value));
  }
  assert.equal(f.ledger.rows().length,6);
});
