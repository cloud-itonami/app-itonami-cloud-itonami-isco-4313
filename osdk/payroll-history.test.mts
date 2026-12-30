import assert from "node:assert/strict";
import test from "node:test";
import { readResults, standard, type Control } from "./monthly-results.mts";
import { previewJournal } from "./payroll-journal.mts";
import { monthlyHistory, type PayrollGraph } from "./payroll-history.mts";

const scope={office:"fixture",month:"2026-08"};
const layout={version:"1",attendance:["出勤日数"],earnings:["基本給(月給)","基本給(時給)"],deductions:[...standard]};
const header="Version,従業員識別子,従業員番号,姓,名,出勤日数,基本給(月給),基本給(時給),"+standard.join(",")+",備考欄";
const row='1,key-1,9001,Sample,Person,20,280000,,14000,2500,25620,1680,6000,8200,"private,\nfield"';
const file={...scope,filename:"確定結果_2026年08月25日支給.csv",csv:"\uFEFF"+header+"\r\n"+row};
const control:Control={...scope,worker:"key-1",employeeNumber:"9001",contract:"c-fixture-1",
  gross:"280000",withheld:"58000",net:"222000",bank:"222000",cash:"0",inKind:"0",
  items:{"基本給(支給)":"280000","健康保険料(控除)":"14000","介護保険料(控除)":"2500",
    "厚生年金保険料(控除)":"25620","雇用保険料(控除)":"1680","所得税(控除)":"6000","住民税(控除)":"8200"}};

function graph():PayrollGraph {
  let stored:ReturnType<PayrollGraph["rows"]>=[],head:string|null=null;
  return {rows:()=>structuredClone(stored),version:()=>head,replace:async(collection,items,expected)=>{
    assert.equal(expected,head);assert.equal(collection,"payroll.fixture.2026-08");
    stored=items.map(item=>({...item,collection}));head="mock1";return head;
  }};
}

test("the typed import feeds the legacy comparison while the stored ledger omits private fields",async()=>{
  const client=graph();
  const book=monthlyHistory(scope,layout,[control],client,()=>true);
  const check=book.validate(file);
  assert.equal(check.review,0);
  assert.equal(client.rows().length,0);
  assert.throws(()=>book.ledger(),/not-recorded/);
  await assert.rejects(book.record("other"),/digest/);
  assert.equal((await book.record(check.digest)).inserted,true);
  assert.equal((await book.record(check.digest)).inserted,false);
  assert.equal(book.validate(file).existing,true);
  assert.match(book.ledger().csv,/"280000","58000","222000"/);
  assert.equal(JSON.parse(book.ledger().json).rows[0].attendance[0].raw,"20");
  assert.doesNotMatch(JSON.stringify(client.rows()),/Sample|Person|private|key-1|9001/);
  assert.match(book.comparisonCsv(),/"9001","c-fixture-1","2026-08","280000".*"8200","58000","222000"/);
  assert.throws(()=>book.validate({...file,csv:file.csv.replace(",20,",",21,")}),/revision-conflict/);
  assert.throws(()=>book.comparisonCsv(),/not-validated/);
});

test("revalidates every permission, denies cross-office, cross-month and stale previews",async()=>{
  const client=graph();
  const grants=new Set(["inspect"]);
  const book=monthlyHistory(scope,layout,[control],client,(s,op)=>s.office==="fixture"&&grants.has(op));
  for(const bad of [{...file,office:"other"},{...file,month:"2026-07"},
    {...file,filename:"確定結果_2026年08月32日支給.csv"}])assert.throws(()=>book.validate(bad));
  const v=book.validate(file);
  await assert.rejects(book.record(v.digest),/access/);
  grants.add("record");
  await book.record(v.digest);
  assert.throws(()=>book.ledger(),/access/);
  assert.throws(()=>book.comparisonCsv(),/access/);
  grants.clear();
  assert.throws(()=>book.validate(file),/access/);
  const stale=graph();
  const alt=monthlyHistory(scope,layout,[control],stale,()=>true);
  const check=alt.validate(file);
  stale.version=()=>"different";
  await assert.rejects(alt.record(check.digest),/stale/);
});

test("requires roster bijection, reviewed layouts and all independently matching item controls",()=>{
  const bad=[file.csv+"\n"+row,header,file.csv.replace("key-1","key-2"),file.csv.replace("9001","9002"),
    file.csv.replace("280000,,","280000,0,"),file.csv.replace("14000,2500","13999,2501"),
    file.csv.replace("14000,2500",",2500"),file.csv.replace("出勤日数","追加"),file.csv.replace("280000","1.5")];
  for(const csv of bad)assert.throws(()=>readResults(scope,layout,[control],{...file,csv}));
  for(const roster of [[control,control],[{...control,net:"222001"}],[{...control,office:"other"}],
      [control,{...control,contract:"alt",employeeNumber:"9002",worker:"key-2"}]]) {
    assert.throws(()=>readResults(scope,layout,roster,file));
  }
});

test("negative and unallocated records remain visible as history but cannot pass to comparison",async()=>{
  const c={...control,gross:"0",net:"-58000",bank:"0",items:{...control.items,"基本給(支給)":"0"}};
  for(const [bank,state] of [["0","mismatch"],[null,"unknown"],["-58000","negative"]]){
    const b=monthlyHistory(scope,layout,[{...c,bank}],graph(),()=>true);
    const v=b.validate({...file,csv:file.csv.replace("280000","0")});
    assert.equal(v.review,1);
    await b.record(v.digest);
    assert.equal(JSON.parse(b.ledger().json).rows[0].allocation,state);
    assert.throws(()=>b.comparisonCsv(),/held/);
  }
});

test("an adjustment or recorded zero outside the legacy six lines never disappears",async()=>{
  const extra={...layout,deductions:[...standard,"年調過不足税額"]};
  const c={...control,items:{...control.items,"年調過不足税額(控除)":"0"}};
  const csv=file.csv.replace("備考欄","年調過不足税額,備考欄").replace("8200,","8200,0,");
  const book=monthlyHistory(scope,extra,[c],graph(),()=>true);
  const v=book.validate({...file,csv});
  await book.record(v.digest);
  assert.match(book.ledger().json,/年調過不足税額/);
  assert.throws(()=>book.comparisonCsv(),/unsupported/);
});

test("a mismapped, held, partial or wrong-company payslip cannot be passed to accounting",()=>{
  const posting={...scope,contract:"c-fixture-1",postingDate:"2026-08-25",number:"1"};
  const accounts={wages:"給料",incomeTax:"所得税",socialInsurance:"社会保険",employmentInsurance:"雇用保険",
    residentTax:"住民税",payable:"未払"};
  const f=(amount:number)=>({amount,provenance:"declared"});
  const deductions={"income-tax-withheld":f(6000),"health-insurance-withheld":f(14000),
    "care-insurance-withheld":f(2500),"employees-pension-withheld":f(25620),
    "employment-insurance-withheld":f(1680),"resident-tax-withheld":f(8200)};
  const slip={document_type:"payslip",employer_id:scope.office,contract_id:posting.contract,
    period:scope.month,currency:"JPY",disposition:"commit",gross:f(280000),deduction_total:f(58000),net:f(222000),deductions};
  const request={op:"draft-entry","source-doc":posting.contract,memo:"payroll 2026-08",
    lines:[280000,6000,42120,1680,8200,222000].map((amount,i)=>({
      side:i===0?"dr":"cr",account:Object.values(accounts)[i],amount,currency:"JPY"}))};
  const draft=previewJournal(posting,accounts,slip,request,()=>true);
  assert.equal(draft.state,"draft");
  assert.equal(draft.csv.trimEnd().split("\r\n").length,7);
  assert.doesNotMatch(draft.csv,/fixture/);
  assert.throws(()=>previewJournal(posting,accounts,slip,request,()=>false),/access/);
  for(const bad of [{...slip,employer_id:"other"},{...slip,disposition:"hold"},
    {...slip,deductions:{...deductions,"x":f(1)}},{...slip,gross:f(1)},
    {...slip,deductions:{...deductions,"resident-tax-withheld":{amount:8200,provenance:"unknown"}}}])
    assert.throws(()=>previewJournal(posting,accounts,bad,request,()=>true));
  const changed=structuredClone(request);
  changed.lines[1].amount++; changed.lines[4].amount--;
  assert.throws(()=>previewJournal(posting,accounts,slip,changed,()=>true),/detail/);
  assert.throws(()=>previewJournal(posting,{...accounts,residentTax:"別科目"},slip,request,()=>true),/detail/);
});

test("restored history checks pay terms only with comparison and documentary access",async()=>{
  const client=graph();
  const schema={...layout,earnings:["基本給(月給)","固定残業手当（みなし）(月給)"]};
  const controls=[{...control,items:{...control.items,"基本給(支給)":"250000","固定残業手当（みなし）(支給)":"30000"}}];
  const data={...file,csv:file.csv.replace("基本給(時給)",schema.earnings[1]!).replace("280000,,","250000,30000,")};
  const source=monthlyHistory(scope,schema,controls,client,()=>true);
  const terms=[{office:scope.office,contract:control.contract,component:"fixed" as const,
    document:"agreement-1",status:"approved" as const,basis:"work-period" as const,
    from:"2026-07-01",through:"2026-07-31",amount:"30000",base:"250000"}];
  const periods=new Map([[control.contract,{from:"2026-07-01",through:"2026-07-31"}]]);
  const v=source.validate(data);
  assert.throws(()=>source.reviewTerms(terms,periods,()=>true),/not-recorded/);
  await source.record(v.digest);
  let compare=false;
  const book=monthlyHistory(scope,schema,controls,client,(_,op)=>op==="inspect"||op==="compare"&&compare);
  assert.equal(book.validate(data).existing,true);
  assert.throws(()=>book.reviewTerms(terms,periods,()=>true),/access/);
  compare=true;
  assert.throws(()=>book.reviewTerms(terms,periods,(_,__,___,doc)=>doc===null),/access/);
  assert.deepEqual(book.reviewTerms(terms,new Map(),()=>true)[0]?.issues,["work-period-unknown"]);
  assert.equal(book.reviewTerms(terms,periods,()=>true)[0]?.status,"item-agrees");
  assert.equal(client.version(),"mock1");
});
