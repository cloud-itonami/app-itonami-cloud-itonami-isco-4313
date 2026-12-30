import { comparePayLines, timeClose, timeItems, type Terms, type Submission } from "./attendance.mts";
import { compareTerms, fixedAllowance, observePay, type Term } from "./pay-terms.mts";
import type { Result } from "./monthly-results.mts";

type Coverage=Parameters<typeof fixedAllowance>[0]["included"];
export type Agreement=Term & {rule:string;included:Coverage;topUpColumn:string};
export type FixedInput={terms:Terms;sheet:Submission;pay:{office:string;result:Result};register:Agreement[]};

// Host supplies a verified roster, a complete evidence register and an independent
// access check. One distinct excess line is required even for a reported zero.
// No proration, statutory classification or delegation of approval to the view.
export function reviewFixed(input:FixedInput,allow:Parameters<typeof compareTerms>[3]){
  const {terms,sheet,register}=input,pay=input.pay.result;
  if(input.pay.office!==terms.office||terms.contract!==pay.contract||terms.payDate!==pay.date||terms.basis!=="monthly"||
     allow(terms.office,pay.contract,pay.date,null)!==true)throw Error("scope");
  const observed=observePay(terms.office,pay,{from:terms.periodStart,through:terms.periodEnd});
  const checks=compareTerms(terms.office,[observed],register,allow);
  const target=checks.find(c=>c.component==="fixed");
  if(!target||target.status!=="item-agrees"||target.documents.length!==1||checks.length!==1)
    throw Error("evidence");
  const term=register.find(t=>t.document===target.documents[0]&&t.contract===terms.contract&&t.component==="fixed");
  if(!term||term.basis!=="work-period"||term.base!==terms.base||term.rule!==terms.rule)
    throw Error("agreement");
  const closed=timeClose(terms,sheet);
  const price=(code:Coverage[number])=>closed.lines.find(l=>l.code===code)!.yen;
  const priced={extra:price("extra"),overtime:price("overtime"),night:price("night"),holiday:price("holiday")};
  const names={extra:"法定内残業手当(月給)",overtime:"残業手当(月給)",night:"深夜残業手当(月給)",holiday:"法定休日手当(月給)"};
  const lines=timeItems(closed);
  lines.set("固定残業手当（みなし）(月給)",term.amount);
  if(typeof term.topUpColumn!=="string"||!/^[^\s()\u0000-\u001f]{1,64}\(月給\)$/u.test(term.topUpColumn)||
    lines.has(term.topUpColumn)||term.topUpColumn==="役員報酬(月給)")throw Error("excess-column");
  const reportedTopUp=pay.populated.find(p=>p.side==="earning"&&p.column===term.topUpColumn)?.yen??null;
  const result=fixedAllowance({guaranteed:term.amount,priced,included:term.included,reportedTopUp});
  // Covered premiums are replaced by the floor and its excess exactly once.
  for(const part of term.included)lines.set(names[part],"0");
  lines.set(term.topUpColumn,result.topUp);
  const gross=String(BigInt(closed.gross)-BigInt(result.covered)+BigInt(term.amount)+BigInt(result.topUp));
  const comparison=comparePayLines({...closed,gross},pay,terms.office,lines);
  const net=String(BigInt(gross)-BigInt(pay.withheld));
  return {gross,net,worked:closed.totals.worked,priced,guaranteed:term.amount,...result,
    checks:comparison.checks,differences:comparison.differences,
    matched:comparison.matched&&comparison.checks.days===true&&result.topUpMatches===true};
}
