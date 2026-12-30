// Trusted, in-process directory adapter for Itonami's CompanyPayWork.
// current() is the payroll administrator's independent assignment, stable
// until replaced or revoked. Never construct it from a client or a file.
import {readCorrection} from "./new-pay-correction.mts";
import {newPayBook} from "./new-pay-book.mts";
import {computeValidationDigest as hash} from "./runtime.mts";

type Host=Parameters<typeof newPayBook>[0];
type Gate=Parameters<Host["authorize"]>[0];
type Actor=Host["actor"];
export type PayAssignment=Readonly<Actor & {
  owner:string;ledger:string;revision:string;journalPin:string;action:"propose"|"approve";
  allowReturn?:boolean;correctionSha?:string;
  contract:string;payDate:string;attendance:string;instruction:string;expiresAt:number;
}>;
const pin=(v:string)=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const code=(v:string)=>typeof v==="string"&&/^[a-z][a-z0-9-]{0,47}$/.test(v);
const same=(a:Actor,b:Actor)=>a.member===b.member&&a.principal===b.principal;

export function payWorkAssignment(host:Host,current:()=>PayAssignment|null){
  const issued=current();
  if(!issued)return null;
  const b=Object.freeze({...issued}),stamp=JSON.stringify(b);
  const {owner,member,principal,ledger:book,attendance,instruction,revision,journalPin,contract,payDate,action,expiresAt}=b;
  const {ledger,time,approvedInstruction,authorize:permitted,correction}=host;
  const read=correction?.read,grant=correction?.authorize;
  if(correction?!pin(b.correctionSha!)||!read||!grant:b.correctionSha!==undefined)return null;
  if(![owner,member,principal,contract].every(code)||![attendance,instruction,revision,journalPin].every(pin)||
    typeof book!=="string"||!/^[a-zA-Z0-9._-]{1,100}$/.test(book)||typeof payDate!=="string"||
    !/^[1-9]\d{3}-\d\d-\d\d$/.test(payDate)||!Number.isFinite(Date.parse(payDate))||
    new Date(payDate).toISOString().slice(0,10)!==payDate||!Number.isSafeInteger(expiresAt)||
    !(action==="propose"||action==="approve")||
    (b.allowReturn!==undefined&&(typeof b.allowReturn!=="boolean"||b.allowReturn&&action!=="approve")))return null;
  const key="payroll."+owner+"."+payDate.slice(0,7)+"."+contract+".generated";
  const deadline=performance.now()+expiresAt-Date.now();
  const bound=()=>current()===issued&&JSON.stringify(issued)===stamp&&same(host.actor,b)&&
    host.time===time&&host.ledger===ledger&&host.approvedInstruction===approvedInstruction&&
    host.authorize===permitted&&host.correction===correction&&correction?.read===read&&correction?.authorize===grant&&
    Date.now()<expiresAt&&performance.now()<deadline;
  function active(scope:PayAssignment){
    try{
      if(!bound()||JSON.stringify(scope)!==stamp)return false;
      const {terms,approval}=time.approvedForPay();
      if(correction&&readCorrection(correction.read(),terms).sha256!==b.correctionSha)return false;
      return approval===attendance&&terms.office===owner&&terms.contract===contract&&terms.payDate===payDate&&
        hash({order:approvedInstruction(),terms})===instruction&&bound();
    }catch{return false;}
  }
  if(!active(b))return null;
  const authorize=(scope:PayAssignment,q:Gate)=>q.key===key&&q.attendance===attendance&&q.instruction===instruction&&
    q.correctionSha===b.correctionSha&&q.draft===undefined&&pin(q.subject)&&active(scope)&&(
      (q.op==="inspect"&&q.mode==="read"&&q.validationDigest===undefined)||
      ((q.op===action||q.op==="return"&&b.allowReturn===true)&&(q.mode==="VALIDATE_ONLY"||q.mode==="VALIDATE_AND_EXECUTE")&&pin(q.validationDigest!)));
  function open(actor:Actor,guard:(q:Gate)=>boolean){
    if(!same(actor,b)||!active(b))throw Error("pay-assignment");
    const work=newPayBook({actor:{member,principal},time,ledger,approvedInstruction,correction,
      authorize:q=>authorize(b,q)&&permitted(q)===true&&guard(q)===true&&bound()});
    // Keep release(), the graph, grants and payroll sources inside the host.
    return Object.freeze({validate:work.validate,apply:work.apply});
  }
  function overview(){
    if(!active(b))throw Error("pay-assignment");
    const result=newPayBook({actor:{member,principal},time,ledger,approvedInstruction,correction,
      authorize:q=>q.op==="inspect"&&authorize(b,q)&&permitted(q)===true&&bound()}).overview();
    if(!active(b))throw Error("pay-assignment");
    return result;
  }
  return Object.freeze({binding:b,active,authorize,open,overview});
}
