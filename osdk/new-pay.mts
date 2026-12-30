// Payroll arithmetic only. Time classification and each deduction come from
// independent employer inputs. No tax rule, bank instruction or approval here.
import {timeClose,timeItems,compareTime,type Submission,type Terms} from "./attendance.mts";
import {fixedAllowance} from "./pay-terms.mts";
import {reviewFixed,type Agreement} from "./fixed-review.mts";
import type {Result} from "./monthly-results.mts";

export const deductionLabels=["所得税","健康保険料","介護保険料","厚生年金保険料","雇用保険料","住民税"] as const;
export type PayPlan={
  office:string;contract:string;payDate:string;rule:string;revision:string;
  register:Agreement[];
  deductions:Record<typeof deductionLabels[number],string>;
  // Explicitly selected by the company. This is a proposed allocation only.
  route:"bank"|"cash";
};
export type PayInput={terms:Terms;sheet:Submission;plan:PayPlan};

export function calculatePay(input:PayInput){
  const {terms:t,sheet,plan:p}=input;
  const closed=timeClose(t,sheet);
  const {office,contract,payDate}=t;
  if(p.office!==office||p.contract!==contract||p.payDate!==payDate||p.rule!==t.rule||
     typeof p.revision!=="string"||!/^[a-z0-9][a-z0-9-]{0,47}$/.test(p.revision)||
     !["bank","cash"].includes(p.route)||!Array.isArray(p.register)||p.register.length>1||
     Object.keys(p).sort().join(",")!=="contract,deductions,office,payDate,register,revision,route,rule")
    throw Error("pay-plan");
  const lines=timeItems(closed);
  const fixed=p.register[0];
  if(fixed){
    if(t.basis!=="monthly"||fixed.status!=="approved"||fixed.component!=="fixed"||
      fixed.contract!==contract||fixed.office!==office||fixed.rule!==t.rule||fixed.base!==t.base||
      fixed.basis!=="work-period"||!fixed.through||fixed.from>t.periodStart||fixed.through<t.periodEnd||
      fixed.topUpColumn!=="超過手当(月給)")throw Error("pay-agreement");
    const price=(code:string)=>closed.lines.find(l=>l.code===code)!.yen;
    const priced={extra:price("extra"),overtime:price("overtime"),night:price("night"),holiday:price("holiday")};
    const coverage=fixedAllowance({guaranteed:fixed.amount,priced,included:fixed.included,reportedTopUp:null});
    const columns={extra:"法定内残業手当(月給)",overtime:"残業手当(月給)",night:"深夜残業手当(月給)",holiday:"法定休日手当(月給)"};
    for(const k of fixed.included)lines.set(columns[k],"0");
    lines.set("固定残業手当（みなし）(月給)",fixed.amount);
    lines.set(fixed.topUpColumn,coverage.topUp);
  }
  const earnings=[...lines].map(([column,yen])=>({column,yen,side:"earning"}));
  if(!p.deductions||Object.keys(p.deductions).length!==deductionLabels.length)throw Error("pay-deductions");
  const deductions=deductionLabels.map(column=>{
    const yen=p.deductions[column];
    if(!Object.hasOwn(p.deductions,column)||typeof yen!=="string"||!/^(0|[1-9]\d{0,11})$/.test(yen))
      throw Error("pay-deductions");
    return {column,yen,side:"deduction"};
  });
  const sum=(rows:{yen:string}[])=>rows.reduce((n,x)=>n+BigInt(x.yen),0n);
  const gross=sum(earnings),withheld=sum(deductions),net=gross-withheld;
  if(net<=0n||gross>900000000000000n)throw Error("pay-balance");
  const {worked,days}=closed.totals;
  const hours=Math.floor(worked/60)+":"+String(worked%60).padStart(2,"0");
  const result:Result={contract,date:payDate,gross:String(gross),withheld:String(withheld),net:String(net),
    bank:p.route==="bank"?String(net):"0",cash:p.route==="cash"?String(net):"0",inKind:"0",
    allocation:"matched",attendance:[{column:"出勤日数",raw:String(days)},{column:"総労働時間",raw:hours}],
    populated:[...earnings,...deductions]};
  const pay={office,result};
  // A consistency check, independent of the host's approval of the inputs.
  const audit=fixed?reviewFixed({terms:t,sheet,register:p.register,pay},
    (o,c,date,doc)=>o===office&&c===contract&&date===payDate&&(doc===null||doc===fixed.document)):
    {...compareTime(closed,result,office),gross:closed.gross,net:result.net,topUpMatches:true};
  if(!audit.matched||!audit.topUpMatches||audit.checks.days!==true||audit.gross!==result.gross||
    audit.net!==result.net||audit.differences.length)throw Error("pay-recheck");
  return {closed,pay,audit};
}
