// An authenticated directory supplies the whole approved monthly assignment.
// The membership list is independent of the available payroll hosts.
import {payWorkAssignment,type PayAssignment} from "./new-pay-assignment.mts";

type Host=Parameters<typeof payWorkAssignment>[0];
type Entry=Readonly<{unit:string;assignment:PayAssignment}>;
export type MonthlyAssignment=Readonly<{
  owner:string;ledger:string;month:string;principal:string;member:string;revision:string;journalPin:string;
  action:"approve"|"propose";entries:readonly Entry[];
}>;
const code=(v:string)=>typeof v==="string"&&/^[a-z][a-z0-9-]{0,47}$/.test(v);
export function monthlyPayWork(hosts:ReadonlyMap<string,Host>,current:()=>MonthlyAssignment|null){
  const issued=current();
  if(!issued)return null;
  const {entries,owner,ledger,month,principal,member,revision,journalPin,action}=issued;
  if(!Array.isArray(entries)||!entries.length||entries.length>500||hosts.size!==entries.length||
    !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month))return null;
  const signature=JSON.stringify(issued);
  const list=entries.map(e=>({unit:e.unit,b:e.assignment,host:hosts.get(e.unit)}));
  const contracts=new Set<string>(),units=new Set<string>(),sources=new Set<Host["ledger"]>();
  for(const {unit,b,host} of list){
    if(!host||!b||!code(unit)||units.has(unit)||contracts.has(b.contract)||sources.has(host.ledger)||
      typeof b.payDate!=="string"||b.payDate.slice(0,7)!==month||b.principal!==principal||b.member!==member||b.revision!==revision||
      b.journalPin!==journalPin||b.owner!==owner||b.ledger!==ledger||b.action!==action)return null;
    sources.add(host.ledger);units.add(unit);contracts.add(b.contract);
  }
  const same=()=>current()===issued&&hosts.size===list.length&&JSON.stringify(issued)===signature&&
    list.every(({unit,host,b},i)=>entries[i]?.assignment===b&&hosts.get(unit)===host);
  const grants=[];
  for(const {unit,host,b} of list){
    const slot=payWorkAssignment(host!,()=>current()===issued&&hosts.get(unit)===host?b:null);
    if(!slot)return null;
    grants.push({unit,host:host!,slot});
  }
  const slots=Object.freeze(grants);
  function valid(){
    try{
      return same()&&slots.every(({unit,host,slot})=>slot.active(slot.binding)&&host.approvedInstruction().unit===unit)&&same();
    }catch{return false;}
  }
  if(!valid())return null;
  // A retained handle must also lose the right to commit on removal of a
  // sibling, replacement of the roster, or a correction to any input.
  const rows=slots.map(({unit,slot})=>{
    const work=Object.freeze({...slot,
      open(actor:Host["actor"],guard:Host["authorize"]){
        if(!valid())throw Error("pay-roster");
        return slot.open(actor,q=>valid()&&guard(q)===true&&valid());
      },
      overview(){
        if(!valid())throw Error("pay-roster");
        const record=slot.overview();
        if(!valid())throw Error("pay-roster");
        return record;
      }
    });
    return Object.freeze({unit,work});
  });
  // No grant can alter the membership. Status checks do not create a plan.
  function read(){
    if(!valid())throw Error("pay-roster");
    const result=slots.map(({unit,slot})=>({unit,contract:slot.binding.contract,...slot.overview()}));
    if(!valid())throw Error("pay-roster");
    return result;
  }
  return Object.freeze({month,owner,ledger,action,expected:Object.freeze(list.map(({unit,b})=>
    Object.freeze({unit,contract:b.contract,payDate:b.payDate}))),rows:Object.freeze(rows),valid,read});
}
