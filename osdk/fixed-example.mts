import type {FixedInput} from "./fixed-review.mts";

// Standalone synthetic ledger: an independently entered total and a separate excess column.
export function exampleFixed():FixedInput{
  const office="test-pay",contract="c1",rule="monthly-1",periodStart="2026-07-01",payDate="2026-08-25";
  const topUpColumn="超過手当(月給)";
  return {
    terms:{office,contract,rule,periodStart,periodEnd:"2026-07-31",payDate,basis:"monthly",base:"280000",
      validFrom:"2026-01-01",validThrough:"2026-12-31",calendar:Array.from({length:31},(_,i)=>i<20?480:0),
      rates:{paid:null,extra:"1800",overtime:"2400",night:"480",holiday:"2400",absence:"1800"},
      leave:{opening:960,grant:0,expired:0}},
    sheet:{office,contract,periodStart,days:Array.from({length:31},(_,i)=>({
      day:"2026-07-"+String(i+1).padStart(2,"0"),paid:0,absent:0,segments:i>=20?[]:[
        {from:540,to:720,part:"regular",night:false},{from:720,to:780,part:"break",night:false},
        {from:780,to:1080,part:"regular",night:false},
        ...(i<6?[{from:1080,to:1140,part:"overtime" as const,night:false}]:[]) ]}))},
    register:[{office,contract,rule,document:"fixture-contract",component:"fixed",status:"approved",
      basis:"work-period",from:"2026-01-01",through:"2026-12-31",base:"280000",amount:"12000",
      included:["overtime"],topUpColumn}],
    pay:{office,result:{contract,date:payDate,gross:"294400",withheld:"58000",net:"236400",cash:"0",
      bank:"236400",inKind:"0",allocation:"matched",
      attendance:[{column:"出勤日数",raw:"20.0"},{column:"総労働時間",raw:"166:00"}],
      populated:[{column:"基本給(月給)",side:"earning",yen:"280000"},
        {column:"固定残業手当（みなし）(月給)",side:"earning",yen:"12000"},
        {column:topUpColumn,side:"earning",yen:"2400"},{column:"所得税",side:"deduction",yen:"58000"}]}}
  };
}
