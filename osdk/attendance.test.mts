import test from "node:test";
import assert from "node:assert/strict";
import {attendanceFields,compareTime,timeClose,type Terms,type Submission} from "./attendance.mts";
import {attendanceBook} from "./attendance-book.mts";
import {readResults,standard} from "./monthly-results.mts";
import type {PayrollGraph} from "./payroll-history.mts";
function fixture(){
  const terms:Terms={office:"demo",contract:"c1",periodStart:"2026-07-01",periodEnd:"2026-07-31",
    payDate:"2026-08-25",validFrom:"2026-01-01",validThrough:"2026-12-31",rule:"sample-v1",
    calendar:Array.from({length:31},(_,i)=>i<21?480:0),basis:"monthly",base:"280000",
    rates:{absence:"1800",paid:null,extra:"1800",overtime:"2400",holiday:"2400",night:"480"},
    leave:{opening:1440,grant:0,expired:0}};
  const sheet:Submission={office:"demo",contract:"c1",periodStart:terms.periodStart,
    days:terms.calendar.map((_,i)=>({day:"2026-07-"+String(i+1).padStart(2,"0"),
      segments:i<20?[{from:540,to:720,part:"regular",night:false},
        {from:720,to:780,part:"break",night:false},{from:780,to:1080,part:"regular",night:false}]:[],
      paid:i===20?480:0,absent:0}))};
  return {terms,sheet};
}
function storage():PayrollGraph {
  let rows:ReturnType<PayrollGraph["rows"]>=[],head:string|null=null;
  return {rows:()=>structuredClone(rows),version:()=>head,replace:async(collection,items,expected)=>{
    assert.equal(head,expected);rows=items.map(item=>({...item,collection}));return head="v"+rows.length;
  }};
}
test("keeps blank, zero, hundredths of a day and 160-hour durations separate",()=>{
 const v=attendanceFields([{column:"出勤日数",raw:"20.5"},{column:"有休残日数",raw:"0.0"},
  {column:"休憩時間",raw:""},{column:"総労働時間",raw:"160:05"}]);
 assert.deepEqual(v.map(x=>x.amount),[2050,0,null,9605]);
 for(const raw of ["0:60","-1:00","08.50","8:1"])assert.throws(()=>attendanceFields([{column:"総労働時間",raw}]));
 assert.throws(()=>attendanceFields([{column:"遅刻回数",raw:"1.5"}]));
 assert.throws(()=>attendanceFields([{column:"備考",raw:""}]));
});
test("monthly scheduled minutes include leave but total worked excludes paid leave and breaks",()=>{
 const {terms,sheet}=fixture();
 const c=timeClose(terms,sheet);
 assert.deepEqual([c.totals.worked,c.totals.break,c.totals.days,c.leave,c.gross],[9600,1200,20,960,"280000"]);
 sheet.days[20].paid=240;sheet.days[20].absent=240;
 assert.equal(timeClose(terms,sheet).gross,"272800");
});
test("hourly wages price paid time once, night is additional and not extra worked minutes",()=>{
 const {terms,sheet}=fixture();terms.basis="hourly";terms.base="1800";terms.rates.paid="1800";terms.rates.absence=null;
 sheet.days[21].segments=[{from:1320,to:1380,part:"holiday",night:true}];
 const c=timeClose(terms,sheet);
 assert.deepEqual([c.totals.worked,c.totals.night,c.gross],[9660,60,"305280"]);
});
test("reject missing days, contract drift, unpriced work, gaps, partial payroll and invalid leave",()=>{
 const reject=(f:(t:Terms,s:Submission)=>void,code:RegExp)=>{
   const {terms,sheet}=fixture();f(terms,sheet);assert.throws(()=>timeClose(terms,sheet),code);
 };
 reject((_,s)=>s.days.pop(),/calendar/);
 reject((_,s)=>s.days[2].day=s.days[1].day,/calendar/);
 reject((_,s)=>s.office="other",/scope/);
 reject(t=>t.validFrom="2026-07-02",/partial/);
 reject(t=>t.leave.expired=1440,/shortfall/);
 reject((_,s)=>s.days[0].segments[0].to++,/interval/);
 reject((_,s)=>s.days[0].segments[0].to--,/interval/);
 reject((_,s)=>s.days[20].paid--,/schedule/);
 reject((t,s)=>{t.rates.night=null;s.days[0].segments[2].night=true;},/missing-rate/);
 reject((t,s)=>{t.rates.extra="1210";s.days[1].segments.push({from:1080,to:1081,part:"extra",night:false});},/fractional/);
 reject(t=>t.rates.paid="100",/double-count/);
});
test("compare a full result with an independent ledger, distinguish a mismatch and missing evidence",()=>{
 const {terms,sheet}=fixture(),closed=timeClose(terms,sheet);
 const scope={office:"demo",month:"2026-08"};
 const layout={version:"1",attendance:["出勤日数","総労働時間"],earnings:["基本給(月給)"],deductions:[...standard]};
 const control={...scope,worker:"p1",contract:"c1",employeeNumber:"9001",gross:"280000",withheld:"58000",net:"222000",
   cash:"0",inKind:"0",bank:"222000",items:{"基本給(支給)":"280000","健康保険料(控除)":"14000",
   "介護保険料(控除)":"2500","厚生年金保険料(控除)":"25620","雇用保険料(控除)":"1680","所得税(控除)":"6000","住民税(控除)":"8200"}};
 const csv=["Version","従業員識別子","従業員番号","姓","名",...layout.attendance,...layout.earnings,...standard,"備考欄"].join(",")+
  "\n1,p1,9001,Test,Only,20.0,160:00,280000,14000,2500,25620,1680,6000,8200,";
 const pay=readResults(scope,layout,[control],{...scope,filename:"確定結果_2026年08月25日支給.csv",csv})[0];
 const compare=()=>compareTime(closed,pay,scope.office);
 assert.equal(compare().matched,true);
 assert.throws(()=>compareTime(closed,pay,"other"),/scope/);
 pay.allocation="unknown";assert.equal(compare().matched,false);pay.allocation="matched";
 pay.attendance[1].raw="159:59";assert.equal(compare().checks.hours,false);
 pay.attendance[1].raw="";assert.equal(compare().checks.hours,null);assert.equal(compare().matched,false);
 pay.attendance[1].raw="160:00";pay.populated[0].column="固定残業手当（みなし）(月給)";
 assert.equal(compare().matched,false);
});
test("journal preserves returns and amendments, no export while awaiting a fresh approval",async()=>{
 const {terms,sheet}=fixture(),g=storage();
 const make=(actor:string)=>attendanceBook(terms,actor,g,()=>true);
 const writer=make("staff"),reviewer=make("reviewer");
 const submit=async()=>writer.apply(writer.validate({action:"submit",sheet}).validationDigest);
 const first=await submit();
 assert.throws(()=>writer.validate({action:"approve",subject:first.topic}),/self-review/);
 assert.throws(()=>reviewer.validate({action:"approve",subject:"other"}),/subject/);
 const old=reviewer.validate({action:"approve",subject:first.topic});
 const second=make("other");
 await second.apply(second.validate({action:"return",subject:first.topic}).validationDigest);
 await assert.rejects(reviewer.apply(old.validationDigest),/stale/);
 assert.throws(()=>writer.export(),/not-approved/);
 const fixed=await submit();
 assert.notEqual(first.topic,fixed.topic);
 await reviewer.apply(reviewer.validate({action:"approve",subject:fixed.topic}).validationDigest);
 assert.equal(writer.export().closed.gross,"280000");
 sheet.days[20].paid=0;sheet.days[20].absent=480;
 const change=await submit();
 assert.throws(()=>reviewer.export(),/not-approved/);
 await reviewer.apply(reviewer.validate({action:"approve",subject:change.topic}).validationDigest);
 assert.equal(make("reader").export().closed.gross,"265600");
 assert.equal(writer.inspect().count,6);
 assert.match(writer.export().csv,/absence,480,-14400/);
 const corrupted=attendanceBook(terms,"reader",{...g,rows:()=>g.rows().slice(1)},()=>true);
 assert.throws(()=>corrupted.export(),/chain/);
});
test("reject unvalidated, wrong receipt, revoked permission and unauthorized export",async()=>{
 const {terms,sheet}=fixture(),g=storage();
 let ok=true;
 const book=attendanceBook(terms,"staff",g,(_,op)=>ok&&op!=="export");
 await assert.rejects(book.apply("bad"),/not-validated/);
 const v=()=>book.validate({action:"submit",sheet});
 v();await assert.rejects(book.apply("other"),/digest/);
 const p=v();ok=false;await assert.rejects(book.apply(p.validationDigest),/access/);
 assert.throws(()=>book.export(),/access/);assert.equal(g.rows().length,0);
});

test("offline resource recomputes item and method checks independently",async()=>{
 const {example,attendanceView}=await import("./attendance-view.mts");
 const d=example(),c=timeClose(d.terms,d.sheet);
 assert.equal(compareTime(c,d.pay.result,d.pay.office).matched,true);
 d.pay.result.bank="221999";
 assert.equal(compareTime(c,d.pay.result,d.pay.office).matched,false);
 d.pay.result.populated[1].yen="14001";
 assert.throws(()=>compareTime(c,d.pay.result,d.pay.office),/pay-totals/);
 const spec=await attendanceView();
 assert.equal(spec.sandboxPolicy,"allow-scripts");
 assert.match(spec.htmlSource,/connect-src 'none'/);
 assert.doesNotMatch(spec.htmlSource,/postMessage|fetch\(|localStorage|indexedDB|sessionStorage|<script[^>]+src=/i);
});
