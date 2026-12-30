import test from "node:test";
import assert from "node:assert/strict";
import { compareTerms,observePay,fixedAllowance,type Term,type Observation } from "./pay-terms.mts";
import type {Result} from "./monthly-results.mts";

const term:Term={office:"sample",contract:"c1",component:"director",document:"minutes-1",status:"approved",
  basis:"pay-date",from:"2025-04-25",through:"2026-03-25",amount:"300000",base:null};
const entry:Observation={office:"sample",contract:"c1",date:"2025-04-25",work:null,director:"300000",base:null,fixed:null};
const run=(t:Term[],o=entry)=>compareTerms("sample",[o],t,()=>true);
test("distinguishes approved, draft, invalid and expressly withdrawn evidence",()=>{
  assert.equal(run([term])[0].status,"item-agrees");
  assert.equal(run([{...term,through:null}])[0].status,"review");
  assert.deepEqual(run([{...term,status:"draft"}])[0].issues,["unverified-source"]);
  assert.deepEqual(run([{...term,status:"withdrawn"}])[0].issues,["no-term"]);
  assert.deepEqual(run([{...term,through:"2025-09-31"}])[0].issues,["term-date"]);
  assert.deepEqual(run([term],{...entry,date:"2025-03-25"})[0].issues,["no-term"]);
});
test("preserves both pay items and flags a simultaneous role change",()=>{
  const observed=observePay("sample",{date:entry.date,contract:"c1",populated:[
    {column:"役員報酬(月給)",side:"earning",yen:"300000"},
    {column:"固定残業手当（みなし）(月給)",side:"earning",yen:"10000"},
    {column:"基本給(月給)",side:"earning",yen:"0"}
  ]} as Result,null);
  const result=run([term,{...term,component:"fixed",document:"terms",amount:"10000",base:"190000"}],observed);
  assert.deepEqual(result.map(x=>x.delta),["0","0"]);
  assert.deepEqual(result.map(x=>x.issues),[["dual-role"],["base-review","dual-role"]]);
});
test("period and pay date are independent, months spanning revisions remain on hold",()=>{
  const t:Term={...term,basis:"work-period",from:"2025-03-10",through:"2025-03-31"};
  assert.deepEqual(run([t])[0].issues,["work-period-unknown"]);
  assert.deepEqual(run([t],{...entry,work:{from:"2025-03-01",through:"2025-03-31"}})[0].issues,["partial-period"]);
  assert.equal(run([t],{...entry,work:{from:"2025-03-10",through:"2025-03-31"}})[0].status,"item-agrees");
});
test("duplicate, ambiguous and denied evidence never silently wins",()=>{
 const newer:Term={...term,document:"minutes-2",amount:"310000",from:"2025-05-01"};
 const c=run([term,newer],{...entry,date:"2025-05-25"})[0];
 assert.deepEqual(c.issues,["amount-mismatch","overlap"]);assert.equal(c.delta,"-10000");
 assert.throws(()=>run([term,term]),/duplicate/);
 assert.throws(()=>compareTerms("sample",[entry,entry],[term],()=>true),/duplicate/);
 assert.throws(()=>compareTerms("sample",[entry],[term],(_,__,___,doc)=>!doc),/access/);
 assert.throws(()=>run([{...term,office:"other"}]),/term/);
 assert.throws(()=>run([term],{...entry,office:"other"}),/scope/);
});
test("recorded zero and absence of a claim stay distinguishable",()=>{
 const blank=run([term],{...entry,director:null})[0],zero=run([term],{...entry,director:"0"})[0];
 assert.equal(blank.delta,null);assert.equal(zero.delta,"-300000");
 assert.deepEqual(blank.issues,["blank-pay"]);
 assert.deepEqual(run([],{...entry,director:null}),[]);
});
test("explicit fixed allowance covers only named components, no inferred zero",()=>{
 const f={guaranteed:"12000",priced:{overtime:"15000",night:"3000",holiday:"4500",extra:"600"},
   included:["overtime" as const],reportedTopUp:"3000"};
 assert.deepEqual(fixedAllowance(f),{covered:"15000",outside:"8100",topUp:"3000",total:"23100",topUpMatches:true});
 const g={...f,guaranteed:"20000",reportedTopUp:null};
 assert.equal(fixedAllowance(g).topUpMatches,null);
 assert.equal(fixedAllowance({...g,reportedTopUp:"0"}).total,"28100");
 assert.equal(fixedAllowance({...f,included:["night","overtime"]}).topUp,"6000");
 assert.throws(()=>fixedAllowance({...f,included:["night","night"]}),/coverage/);
 assert.throws(()=>fixedAllowance({...f,priced:{...f.priced,extra:""}}),/amount/);
});
