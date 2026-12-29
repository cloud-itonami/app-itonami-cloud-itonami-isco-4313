import assert from "node:assert/strict";
import test from "node:test";
import {reviewFixed,type FixedInput} from "./fixed-review.mts";
import {exampleFixed} from "./fixed-example.mts";
const review=(input:FixedInput)=>reviewFixed(input,()=>true);

test("six hours at 2400 yield 2400 above the floor, never pay the same overtime twice",()=>{
  const x=exampleFixed(),p=x.pay.result,r=review(x);
  assert.deepEqual([r.covered,r.outside,r.topUp,r.gross,r.net,r.matched],["14400","0","2400","294400","236400",true]);
  p.populated.push({column:"残業手当(月給)",side:"earning",yen:"14400"});
  p.gross="308800";p.net=p.bank="250800";
  assert.deepEqual(review(x).differences,["残業手当(月給)"]);
  assert.equal(review(x).matched,false);
});
test("under the floor, a blank excess is not a reported zero",()=>{
  const x=exampleFixed(),p=x.pay.result;
  for(const day of x.sheet.days.slice(0,3))day.segments.pop();
  p.attendance[1].raw="163:00";p.gross="292000";p.net=p.bank="234000";p.populated[2].yen="0";
  const r=review(x);
  assert.deepEqual([r.covered,r.topUp,r.gross,r.matched],["7200","0","292000",true]);
  p.populated.splice(2,1);
  assert.equal(review(x).topUpMatches,null);
  assert.equal(review(x).matched,false);
});
test("weekend premium and night supplement stay outside an overtime-only agreement",()=>{
  const x=exampleFixed(),p=x.pay.result;
  x.sheet.days[24].segments=[{from:1320,to:1380,part:"holiday",night:true}];
  p.populated.push({column:"法定休日手当(月給)",side:"earning",yen:"2400"},{column:"深夜残業手当(月給)",side:"earning",yen:"480"});
  p.attendance[0].raw="21";p.attendance[1].raw="167:00";p.gross="297280";p.net=p.bank="239280";
  const r=review(x);
  assert.deepEqual([r.outside,r.topUp,r.matched],["2880","2400",true]);
  p.bank="239279";assert.equal(review(x).matched,false);
});
test("hold drafts, ambiguous coverage, unbound offices, missing permissions and partial periods",()=>{
  const reject=(edit:(x:FixedInput)=>void,why:RegExp)=>{const x=exampleFixed();edit(x);assert.throws(()=>review(x),why)};
  reject(x=>x.register[0].status="draft",/evidence/);
  reject(x=>x.register[0].through="2026-07-30",/evidence/);
  reject(x=>x.register.push({...x.register[0],document:"other"}),/evidence/);
  reject(x=>x.register[0].rule="different",/agreement/);
  reject(x=>x.pay.office="different",/scope/);
  reject(x=>x.register[0].topUpColumn="基本給(月給)",/excess-column/);
  assert.throws(()=>reviewFixed(exampleFixed(),(_,__,___,doc)=>doc===null),/access/);
  const x=exampleFixed();x.pay.result.attendance[0].raw="";
  assert.equal(review(x).matched,false);
});
