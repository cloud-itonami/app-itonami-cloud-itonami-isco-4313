import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {filingExample,registerExample} from "./filing-example.mts";
import {filingBook,type FilingClient} from "./filing-book.mts";
import {reviewBook} from "./filing-control.mts";
import {reconcileFilings} from "./filing-reconcile.mts";
const hash=(text:string)=>createHash("sha256").update(text).digest("hex");
const {scope,events,sources}=filingExample(hash);
const sample=registerExample();

test("count required cases even without a single notification or record",()=>{
  const missing=reconcileFilings(scope,[],registerExample(0));
  assert.deepEqual(missing.cases.map(c=>[c.status,c.due]),[["missing","future"],["missing","unknown"],["missing","due"]]);
  const before=reconcileFilings(scope,events.slice(0,11),registerExample(11));
  assert.deepEqual(before.cases.map(c=>[c.kind,c.status]),[["corrected","pending"],["completed","pending"],[null,"missing"]]);
  assert.equal(before.notices[0].revision,"prior");
  const final=reconcileFilings(scope,events.toReversed(),sample);
  assert.deepEqual(final.totals,{expected:3,evidenced:2,pending:0,missing:1,unlisted:1,due:1,
    notices:4,unlinked:1,prior:2,possibleDuplicates:1});
  assert.equal(final.cases[2].kind,"error");assert.equal(final.notices[1].possibleDuplicate,true);
  assert.equal(final.notices[3].caseId,null);
  assert.equal(reconcileFilings(scope,events,{...sample,links:[]}).totals.unlinked,4);
});
test("never join a shared screen, other year, kind, duplicated notice or ambiguous target by inference",()=>{
  for(const plan of [{...sample,office:"another"},{...sample,year:2025},{...sample,asOf:events[1].at},
    {...sample,links:[...sample.links,sample.links[0]]},{...sample,links:[{notice:"n1",record:"a3"}]},
    {...sample,links:[{notice:"n3",record:"n3"}]},{...sample,expected:[...sample.expected,sample.expected[0]]},
    {...sample,extra:true}])assert.throws(()=>reconcileFilings(scope,events,plan));
  const other=registerExample();other.expected[0].flow="leave";
  assert.throws(()=>reconcileFilings(scope,events,other),/register-flow/);
  const changed=structuredClone(events);changed[0].screen="another";
  assert.throws(()=>reconcileFilings(scope,changed,sample),/register-link/);
  assert.throws(()=>reconcileFilings({...scope,year:null},[],sample));
});
function fixture(){
  let head:string|null=null;
  const flags={notice:true,records:true,identity:"operator",revision:"",digest:"",sql:true};
  function store(){
    let saved:ReturnType<FilingClient["rows"]>=[];
    return {version:()=>head,rows:()=>structuredClone(saved),
      sql:()=>({basisCid:"basis",rows:flags.sql?structuredClone(saved):[]}),
      replace:async(collection,rows,expected)=>{
        assert.equal(expected,head);saved=rows.map(r=>({...r,collection}));head=hash(JSON.stringify(saved));return head;
      }
    } satisfies FilingClient;
  }
  const book=filingBook(scope,store(),()=>true,e=>flags.records?Buffer.from(sources.get(e.id)!):null);
  const control=store();
  function open(){
    return reviewBook(scope,book,control,{authorize:q=>q.op==="inspect"||
      q.approval===flags.revision&&(q.op!=="append"||q.validationDigest===flags.digest)?flags.identity:null,
      notice:e=>flags.notice?Buffer.from(sources.get(e.id)!):null});
  }
  const save=async(count:number)=>book.append(book.validate(events.slice(0,count)).validationDigest);
  const validate=(r:ReturnType<typeof open>,input=registerExample())=>{
    const p=r.validate(input);flags.revision=p.approval;flags.digest=p.validationDigest;return p;
  };
  return {save,open,flags,validate};
}
test("a new record invalidates a prior review, preserve exact revisions and reauthenticate on every export",async()=>{
  const {save,open,flags,validate}=fixture();await save(11);
  const r=open(),a=validate(r,registerExample(11));await r.append(a.validationDigest);
  assert.equal(r.export().report.totals.pending,2);
  await save(15);assert.throws(()=>r.export(),/review-stale/);
  const b=validate(r);assert.equal(b.revision,2);await r.append(b.validationDigest);
  const repeat=validate(r,{...sample,expected:sample.expected.toReversed()});
  assert.equal((await r.append(repeat.validationDigest)).added,false);
  const out=r.export();assert.equal(out.approval,b.approval);assert.equal(out.cases.split("\r\n").length,6);
  assert.equal(out.notices.split("\r\n").length,6);
  assert.deepEqual(JSON.parse(out.json).events,events);
  const changed=registerExample();changed.links.push({notice:"n4",record:"s2"});
  const c=validate(r,changed);assert.equal(c.revision,3);await r.append(c.validationDigest);
  assert.equal(r.export().report.totals.unlinked,0);
  flags.notice=false;assert.throws(()=>r.export(),/review-notice/);flags.notice=true;
  flags.records=false;assert.throws(()=>r.export(),/evidence/);flags.records=true;
  flags.sql=false;assert.throws(()=>r.export(),/register-sql/);flags.sql=true;
  flags.revision=a.approval;assert.throws(()=>r.export(),/review-access/);
  flags.revision=c.approval;assert.throws(()=>r.export(),/review-access/);
});
test("reject a stale graph, changed actor, unauthorized append and replay of a consumed plan",async()=>{
  const {open,save,flags,validate}=fixture();await save(11);
  const r=open(),a=validate(r,registerExample(11));
  await save(15);await assert.rejects(r.append(a.validationDigest),/review-stale/);
  const b=validate(r);flags.digest="wrong";await assert.rejects(r.append(b.validationDigest),/review-access/);
  await assert.rejects(r.append(b.validationDigest),/review-validation/);
  const ok=open(),c=validate(ok);flags.identity="other";
  await assert.rejects(ok.append(c.validationDigest),/review-access/);
  const many=registerExample();
  for(let i=0;i<1000;i++)many.expected.push({caseId:"case-"+i,flow:"regular",followUp:null});
  const large=open(),d=validate(large,many);await large.append(d.validationDigest);
  assert.equal(large.export().report.totals.missing,1001);
  large.lock();assert.throws(()=>large.export(),/review-access/);
});
