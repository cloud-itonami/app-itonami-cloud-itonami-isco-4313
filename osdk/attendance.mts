// Pure local preview and host validation share the same arithmetic. All times
// are civil minutes in the contract calendar. Rates and classification are
// independent inputs, never inferred from clock time or from the payroll output.
function check(ok: unknown, why:string): asserts ok {
  if (!ok) throw Error(why);
}
function date(s:string) {
  check(typeof s==="string" && /^[1-9]\d{3}-\d\d-\d\d$/.test(s) &&
    Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s,"date");
  return s;
}
function minutes(n:number) {
  check(Number.isInteger(n) && n>=0 && n<=1440,"minutes");
  return n;
}
function yen(value:string) {
  check(typeof value==="string" && /^(0|[1-9]\d{0,11})$/.test(value),"yen");
  return BigInt(value);
}
function ref(value:string) {
  check(typeof value==="string" && /^[a-z0-9][a-z0-9-]{0,47}$/.test(value),"reference");
  return value;
}
export function attendanceFields(fields:readonly {column:string;raw:string}[]) {
  const seen=new Set<string>();
  return fields.map(({column,raw})=>{
    check(typeof column==="string" && column.length<=96 && !seen.has(column) && typeof raw==="string","column");
    seen.add(column);
    const unit=column.includes("時間")?"minutes":column.includes("日数")?"hundredthsOfDay":column.includes("回数")?"count":null;
    check(unit,"unknown-unit");
    if(raw==="")return {column,raw,unit,amount:null};
    if(unit==="minutes"){
      check(/^\d{1,4}:[0-5]\d$/.test(raw),"duration");
      const [h,m]=raw.split(":").map(Number);
      return {column,raw,unit,amount:h*60+m};
    }
    check(/^\d{1,5}(?:\.\d{1,2})?$/.test(raw),"quantity");
    const [n,d=""]=raw.split(".");
    const hundredths=Number(n)*100+Number(d.padEnd(2,"0"));
    check(unit!=="count"||hundredths%100===0,"count");
    return {column,raw,unit,amount:unit==="count"?hundredths/100:hundredths};
  });
}

type Part="regular"|"extra"|"overtime"|"holiday"|"break";
export type Shift={day:string;segments:{from:number;to:number;part:Part;night:boolean}[];paid:number;absent:number};
export type Terms={
  office:string;contract:string;periodStart:string;periodEnd:string;payDate:string;
  validFrom:string;validThrough:string;rule:string;calendar:number[];
  basis:"monthly"|"hourly";base:string;rates:Record<Exclude<Part,"break"|"regular">|"night"|"absence"|"paid",string|null>;
  leave:{opening:number;grant:number;expired:number};
};
export type Submission={office:string;contract:string;periodStart:string;days:Shift[]};
const parts=["regular","extra","overtime","holiday","break"] as const;
const components=["regular","paid","extra","overtime","holiday","night","absence"] as const;
function requireKeys(o:object,keys:readonly string[]){
  check(o && Object.keys(o).sort().join("|")===[...keys].sort().join("|") &&
    Object.keys(o).length===keys.length && keys.every(k=>Object.hasOwn(o,k)),"fields");
}

export function timeClose(terms:Terms,sheet:Submission) {
  requireKeys(terms,["office","contract","periodStart","periodEnd","payDate","validFrom","validThrough","rule","calendar","basis","base","rates","leave"]);
  requireKeys(sheet,["office","contract","periodStart","days"]);
  check(ref(terms.office)===sheet.office && ref(terms.contract)===sheet.contract &&
    date(terms.periodStart)===sheet.periodStart,"scope");
  ref(terms.rule);
  check(date(terms.validFrom)<=terms.periodStart&&date(terms.validThrough)>=date(terms.periodEnd),"partial-contract");
  check(date(terms.payDate)>=terms.periodEnd,"advance-pay");
  const length=(Date.parse(terms.periodEnd)-Date.parse(terms.periodStart))/86400000+1;
  check(length>=1&&length<=31 && Array.isArray(sheet.days)&&Array.isArray(terms.calendar)&&
    terms.calendar.length===length && sheet.days.length===length,"calendar");
  check(terms.basis==="monthly"||terms.basis==="hourly","basis");
  const base=yen(terms.base);
  check(base>0n,"base");
  requireKeys(terms.rates,["paid","extra","overtime","holiday","night","absence"]);
  for(const value of Object.values(terms.rates))if(value!==null)yen(value);
  const t={days:0,scheduled:0,worked:0,regular:0,extra:0,overtime:0,holiday:0,night:0,break:0,paid:0,absence:0};
  for(let i=0;i<length;i++){
    const s=sheet.days[i],planned=minutes(terms.calendar[i]);
    requireKeys(s,["day","segments","paid","absent"]);
    check(Date.parse(date(s.day))===Date.parse(terms.periodStart)+i*86400000,"calendar-order");
    check(Array.isArray(s.segments)&&s.segments.length<=96,"segments");
    let regular=0,worked=0,last:number|null=null;
    for(const part of s.segments){
      requireKeys(part,["from","to","part","night"]);
      const {part:k,from,to,night}=part;
      check(parts.includes(k)&&typeof night==="boolean"&&minutes(from)<minutes(to)&&(last===null||last===from),"interval");
      last=to;
      const span=to-from;
      t[k]+=span;
      if(k==="break"){check(!night,"break");continue;}
      if(night)t.night+=span;
      worked+=span;
      if(k==="regular")regular+=span;
      if(k==="holiday")check(!planned,"holiday-calendar");
    }
    check(!s.segments.length||worked>0,"break-only");
    check(regular+minutes(s.paid)+minutes(s.absent)===planned,"schedule-mismatch");
    check(worked+s.paid+s.absent+tallyBreak(s)<=1440,"duration");
    if(worked)t.days++;
    t.scheduled+=planned;t.worked+=worked;t.paid+=s.paid;t.absence+=s.absent;
  }
  requireKeys(terms.leave,["opening","grant","expired"]);
  for(const n of Object.values(terms.leave))check(Number.isInteger(n)&&n>=0&&n<=1_000_000,"leave");
  const leave=terms.leave.opening+terms.leave.grant-terms.leave.expired-t.paid;
  check(leave>=0,"leave-shortfall");
  check(t.scheduled>0||terms.basis==="hourly","no-schedule");
  const lines:{code:typeof components[number];minutes:number;yen:string}[]=[];
  let gross=0n;
  for(const code of components){
    const count=t[code];
    let value=0n;
    if(terms.basis==="monthly"&&code==="regular")value=base;
    else if((code==="absence"&&terms.basis==="hourly")||(code==="paid"&&terms.basis==="monthly")){
      check(terms.rates[code]===null,"double-count");
    }else if(count){
      const rate=code==="regular"?terms.base:terms.rates[code];
      check(rate!==null&&yen(rate)>0n,"missing-rate");
      const product=yen(rate)*BigInt(count);
      check(product%60n===0n,"fractional-yen");
      value=(code==="absence"?-1n:1n)*product/60n;
    }
    gross+=value;
    lines.push({code,minutes:count,yen:String(value)});
  }
  check(gross>=0n,"negative-pay");
  return {office:terms.office,contract:terms.contract,periodStart:terms.periodStart,periodEnd:terms.periodEnd,
    payDate:terms.payDate,rule:terms.rule,basis:terms.basis,totals:t,leave,lines,gross:String(gross)};
}
function tallyBreak(s:Shift){return s.segments.reduce((n,p)=>n+(p.part==="break"?p.to-p.from:0),0);}

export type ClosedTime=ReturnType<typeof timeClose>;
type PayCheck={
  contract:string;date:string;gross:string;withheld:string;net:string;allocation:string;
  attendance:{column:string;raw:string}[];populated:{column:string;side:string;yen:string}[];
  cash:string|null;bank:string|null;inKind:string|null;
};
export function timeItems(closed:ClosedTime){
  const names={regular:"基本給",paid:"有給手当",extra:"法定内残業手当",overtime:"残業手当",holiday:"法定休日手当",night:"深夜残業手当",absence:"欠勤控除"};
  const expected=new Map(closed.lines.map(l=>[names[l.code]+(closed.basis==="monthly"?"(月給)":"(時給)"),l.yen]));
  return expected;
}

export function compareTime(closed:ClosedTime,pay:PayCheck,office:string){
  return comparePayLines(closed,pay,office,timeItems(closed));
}

// Pure reconciliation only. The caller must derive the expected lines from a
// reviewed schedule. Neither this function nor a match authorizes an approval.
export function comparePayLines(closed:ClosedTime,pay:PayCheck,office:string,lines:ReadonlyMap<string,string>){
  const expected=new Map(lines);
  check([...expected.values()].reduce((sum,n)=>sum+BigInt(n),0n)===BigInt(closed.gross),"line-total");
  check(office===closed.office && closed.contract===pay.contract && pay.date===closed.payDate,"scope");
  const columns=new Set<string>();
  let gross=0n,withheld=0n;
  const read=(s:string)=>{
    check(typeof s==="string" && /^(0|-?[1-9]\d{0,14})$/.test(s),"pay-amount");
    return BigInt(s);
  };
  for(const p of pay.populated){
    check(typeof p.column==="string" && !columns.has(p.column),"pay-column");
    columns.add(p.column);
    if(p.side==="earning")gross+=read(p.yen);
    else {check(p.side==="deduction"&&!/\((月給|時給|日給)\)$/.test(p.column),"pay-side");withheld+=read(p.yen);}
  }
  check(gross===read(pay.gross)&&withheld===read(pay.withheld)&&gross-withheld===read(pay.net),"pay-totals");
  const methods=[pay.cash,pay.bank,pay.inKind];
  const allocation=methods.every(v=>v!==null&&read(v)>=0n) &&
    methods.reduce<bigint>((n,v)=>n+read(v!),0n)===read(pay.net);
  const fields=attendanceFields(pay.attendance);
  const value=(c:string)=>fields.find(f=>f.column===c)?.amount;
  const hours=value("総労働時間"),days=value("出勤日数");
  const checks={
    hours:hours==null?null:hours===closed.totals.worked,
    days:days==null?null:days===closed.totals.days*100,
    gross:closed.gross===pay.gross,
    takeHome:BigInt(closed.gross)-BigInt(pay.withheld)===BigInt(pay.net),
    methods:allocation&&pay.allocation==="matched"
  };
  const differences:string[]=[];
  for(const item of pay.populated.filter(p=>p.side==="earning")){
    if(expected.get(item.column)!==item.yen)differences.push(item.column);
    expected.delete(item.column);
  }
  for(const [column,v] of expected)if(v!=="0")differences.push(column);
  const matched=checks.hours===true&&checks.days!==false&&checks.gross&&checks.takeHome&&checks.methods&&!differences.length;
  return {checks,differences,matched};
}
