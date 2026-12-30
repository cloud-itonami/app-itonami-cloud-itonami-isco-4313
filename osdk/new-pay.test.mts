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
async function fixture(){
  const x=payExample(),timeLedger=storage(),ledger=storage();
  let allowed=true,calc=true;
  const time=(actor:string)=>attendanceBook(x.terms,actor,timeLedger,(_k,op)=>op!=="calculate"||calc);
  const maker=time("worker"),manager=time("manager");
  const submit=async()=>{
    const receipt=maker.validate({action:"submit",sheet:x.sheet});
    await maker.apply(receipt.validationDigest);
    return receipt.topic;
  };
  const approve=async(subject:string)=>manager.apply(manager.validate({action:"approve",subject}).validationDigest);
  const pay=(principal:string,member=principal)=>newPayBook({actor:{principal,member},ledger,time:time(principal),
    approvedInstruction:()=>({unit:"unit-1",accounts:sampleChart,number:"1",plan:x.plan}),
    authorize:q=>allowed&&(q.op==="inspect"||q.op==="release"||q.mode==="VALIDATE_ONLY"||!!q.validationDigest)});
  return {x,ledger,submit,approve,pay,revoke(){allowed=false;},noTime(){calc=false;}};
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
