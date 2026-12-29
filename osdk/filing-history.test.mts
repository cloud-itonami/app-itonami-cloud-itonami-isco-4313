import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {filingBook,type FilingClient} from "./filing-book.mts";
import {filingReport,type FilingEvent} from "./filing-history.mts";
import {filingExample} from "./filing-example.mts";
const {events,scope,sources}=filingExample(s=>createHash("sha256").update(s).digest("hex"));
const copy=(x:Partial<FilingEvent>)=>({...events[0],...x});
const read=(e:FilingEvent[])=>filingReport(scope,e);

test("preserve simultaneous notices without attributing attempts or completion",()=>{
  const r=read([...events.slice(0,4),events[0]]);
  assert.deepEqual([r.notices,r.noticeScreens,r.cases.length,r.possibleDuplicates],[4,2,0,["n2"]]);
  assert.throws(()=>read([events[0],copy({kind:"corrected"})]),/collision/);
  assert.throws(()=>read([copy({attempt:"guess"})]),/link/);
  assert.equal(filingReport({...scope,year:null},[copy({year:null,screen:null})]).unlinked,1);
  assert.throws(()=>filingReport({...scope,year:null},[{...events[4],year:null}]),/record/);
});
test("case chain is independent of arrival order and screen or notice counts",()=>{
  const r=read(events.toReversed());
  assert.deepEqual(r,read(events));
  assert.deepEqual(r.cases.map(c=>[c.kind,c.revisions]),[["issued",2],["document",2],["error",1]]);
  assert.equal(read(events.slice(0,7)).cases[0].evidenceThrough,"incomplete");
  assert.equal(read(events.slice(0,11)).cases[1].evidenceThrough,"incomplete");
  assert.equal(r.cases[1].evidenceThrough,"result-file");
});
test("no approval carry-over, branching, receipt reuse, invalid timestamps or cross-office entries",()=>{
  const change=(index:number,attrs:Partial<FilingEvent>)=>events.map((v,i)=>index===i?{...v,...attrs}:v);
  assert.throws(()=>read(change(13,{kind:"issued"})),/transition/);
  assert.throws(()=>read(change(9,{attempt:"try-one"})),/transition/);
  assert.throws(()=>read(change(12,{attempt:"try-one"})),/reused/);
  assert.throws(()=>read(change(10,{previous:"s1"})),/fork/);
  assert.throws(()=>read(events.filter(e=>e.id!=="s3")),/orphan/);
  assert.throws(()=>read(change(9,{flow:"join"})),/transition/);
  for(const bad of [{year:2025},{office:"wrong"},{at:"2026-02-30T00:00:00.000Z"},{id:"=1"},{name:"extra"}])
    assert.throws(()=>read([copy(bad as Partial<FilingEvent>)]),/event/);
});
function fixture(){
  let saved:ReturnType<FilingClient["rows"]>=[],head:string|null=null;
  const flags={append:true,read:true,export:true,evidence:true,sql:true};
  const client:FilingClient={
    version:()=>head,rows:()=>structuredClone(saved),
    async replace(collection,items,expected){
      assert.equal(head,expected);saved=items.map(r=>({...r,collection}));head="h"+saved.length;return head;
    },
    sql:()=>({basisCid:"base",rows:flags.sql?saved.map(r=>({...r})):[]})
  };
  const book=filingBook(scope,client,(_,op)=>flags.read&&(op==="inspect"||flags[op]),e=>
    flags.evidence?new TextEncoder().encode(sources.get(e.id)):null);
  return {client,book,flags,advance:()=>{head="new";}};
}
test("revalidate the independent document register and permissions, export only reconciled history",async()=>{
  const {client,book,flags,advance}=fixture();
  const v=()=>book.validate(events).validationDigest;
  const d=v();flags.append=false;
  await assert.rejects(book.append(d),/access/);
  assert.equal(client.version(),null);
  flags.append=true;const initial=v();flags.evidence=false;
  await assert.rejects(book.append(initial),/evidence/);
  flags.evidence=true;const stale=v();advance();
  await assert.rejects(book.append(stale),/stale/);
  await assert.rejects(book.append("arbitrary"),/digest/);
  assert.equal((await book.append(v())).inserted,15);
  assert.equal((await book.append(v())).inserted,0);
  const proof=book.export();
  assert.deepEqual(JSON.parse(proof.json).events,events);
  assert.equal(proof.csv.split("\r\n").length,17);
  flags.sql=false;assert.throws(()=>book.export(),/sql-mismatch/);
  flags.sql=true;flags.export=false;assert.throws(()=>book.export(),/access/);
  flags.export=true;flags.evidence=false;assert.throws(()=>book.export(),/evidence/);
  flags.read=false;assert.throws(()=>v(),/access/);
});
