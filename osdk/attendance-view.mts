import {readFile} from "node:fs/promises";
import {stripTypeScriptTypes} from "node:module";
import {timeClose,compareTime,type Terms,type Submission} from "./attendance.mts";

export function example(){
  const calendar=Array.from({length:31},(_,i)=>{
    const weekday=new Date(Date.UTC(2026,6,i+1)).getUTCDay();
    return weekday===0||weekday===6||[3,10].includes(i+1)?0:480;
  });
  const terms:Terms={office:"emp-fixture",contract:"c-fixture-1",periodStart:"2026-07-01",periodEnd:"2026-07-31",
    payDate:"2026-08-25",validFrom:"2026-01-01",validThrough:"2026-12-31",rule:"example-v1",calendar,
    basis:"monthly",base:"280000",rates:{absence:"1800",paid:null,extra:"1800",overtime:"2400",holiday:"2400",night:"480"},
    leave:{opening:1440,grant:0,expired:0}};
  const sheet:Submission={office:terms.office,contract:terms.contract,periodStart:terms.periodStart,
    days:calendar.map((n,i)=>({day:"2026-07-"+String(i+1).padStart(2,"0"),
    segments:n&&i!==30?[{from:540,to:720,part:"regular",night:false},{from:720,to:780,part:"break",night:false},
      {from:780,to:1080,part:"regular",night:false}]:[],paid:i===30?480:0,absent:0}))};
  const result={contract:terms.contract,date:terms.payDate,gross:"280000",withheld:"58000",net:"222000",
    bank:"222000",cash:"0",inKind:"0",allocation:"matched",
    attendance:[{column:"出勤日数",raw:"20.0"},{column:"総労働時間",raw:"160:00"}],
    populated:[{column:"基本給(月給)",side:"earning",yen:"280000"},
      ...["健康保険料","介護保険料","厚生年金保険料","雇用保険料","所得税","住民税"].map((column,i)=>({
        column,side:"deduction",yen:["14000","2500","25620","1680","6000","8200"][i]}))]};
  return {terms,sheet,pay:{office:terms.office,result}};
}

function mount() {
  const el=(id:string)=>document.getElementById(id)!;
  const status=el("status"),output=el("result"),source=el("source") as HTMLInputElement;
  let revision=0;
  function clear(){
    revision++;status.textContent="";output.hidden=true;
    for(const id of ["caption","metrics","detail","part","records","checks"])el(id).replaceChildren();
  }
  const yen=(n:string)=>BigInt(n).toLocaleString("ja-JP")+" 円";
  const hours=(n:number)=>Math.floor(n/60)+":"+String(n%60).padStart(2,"0");
  const row=(id:string,fields:string[])=>{
    const tr=document.createElement("tr");
    for(const value of fields){const entry=document.createElement("td");entry.textContent=value;tr.append(entry);}
    el(id).append(tr);
  };
  function show(data:ReturnType<typeof example>,title:string){
    const {terms,sheet,pay}=data,c=timeClose(terms,sheet);
    const v=compareTime(c,pay.result,pay.office),t=c.totals;
    el("caption").textContent=title+"　"+terms.periodStart+" 〜 "+terms.periodEnd+" 勤務　／　"+terms.payDate+" 支給";
    const metric=(label:string,value:string)=>{
      const card=document.createElement("div"),amount=document.createElement("strong");
      amount.textContent=value;card.append(label,amount);el("metrics").append(card);
    };
    metric("実働時間",hours(t.worked));metric("有休残時間",hours(c.leave));metric("計算した総支給額",yen(c.gross));
    metric("控除後の試算",yen(String(BigInt(c.gross)-BigInt(pay.result.withheld))));
    el("detail").textContent="出勤 "+t.days+" 日　／　休憩 "+hours(t.break)+"　／　有休 "+hours(t.paid)+"　／　欠勤 "+hours(t.absence);
    for(const [label,ok] of [["総労働時間",v.checks.hours],["出勤日数",v.checks.days],["支給項目",!v.differences.length],
      ["支給合計",v.checks.gross],["差引支給額",v.checks.takeHome],["支払方法の合計",v.checks.methods]] as const){
      const item=document.createElement("li");
      item.textContent=label+"　"+(ok===null?"未記録":ok?"一致":"差異あり");item.className=ok?"ok":"hold";
      el("checks").append(item);
    }
    const labels={regular:"基本給",extra:"所定外",overtime:"時間外",holiday:"休日",night:"深夜加算",paid:"有休加算",absence:"欠勤控除"};
    for(const line of c.lines)row("part",[labels[line.code],hours(line.minutes),yen(line.yen)]);
    const names={regular:"所定",extra:"所定外",overtime:"時間外",holiday:"休日",break:"休憩"};
    for(const [i,d] of sheet.days.entries())row("records",[d.day.slice(5),hours(terms.calendar[i]),
      d.segments.map(p=>hours(p.from)+"–"+hours(p.to)+" "+names[p.part]+(p.night?"・深夜":"")).join(" ／ ")||"—",
      hours(d.paid),hours(d.absent)]);
    status.textContent=v.matched?"総労働時間と支給額が一致しました":"要確認　未記録の時間または差異があります";
    status.className=v.matched?"ok":"hold";output.hidden=false;
  }
  for(const id of ["sample","absent","missing"]){
    el(id).onclick=()=>{
      source.value="";clear();
      const d=example();
      if(id==="absent"){d.sheet.days[30].paid=0;d.sheet.days[30].absent=480;}
      if(id==="missing")d.pay.result.attendance[1].raw="";
      show(d,id==="sample"?"合成例":id==="absent"?"合成例・有休を欠勤に訂正":"合成例・給与の総労働時間が空欄");
    };
  }
  source.onchange=async()=>{
    clear();const version=revision,file=source.files?.[0];if(!file)return;
    try{
      if(file.size>1000000)throw Error("file-size");
      const data=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer()));
      if(revision===version)show(data,"選択したファイル");
    }catch(e){
      if(revision!==version)return;
      clear();status.className="hold";
      const code=e instanceof Error && /^[a-z-]{1,30}$/.test(e.message)?e.message:"format";
      status.textContent="照合を中止しました。契約・日付・時間区分・金額の指定を確認してください（"+code+"）。";
    }
  };
  el("clear").onclick=()=>{source.value="";clear();};
  el("sample").click();
}

const csp="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'";
export async function attendanceView(){
 const raw=await readFile(new URL("./attendance.mts",import.meta.url),"utf8");
 const script=stripTypeScriptTypes(raw).replace(/^export /gm,"")+"\n"+example.toString()+"\n("+mount.toString()+")();";
 if(/^\s*(import|export)\b|<\/script/i.test(script))throw Error("non-static");
 const htmlSource=`<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>勤怠と給与の照合</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#192f33;background:#f3f5f1;font:16px/1.65 system-ui,sans-serif}
main{margin:auto;max-width:900px;padding:clamp(12px,4vw,36px)}h1,h2,p{margin:.5em 0}h1{font-size:1.7rem}h2{font-size:1.13rem}
small{color:#185d54;font-weight:700}button,input{font:inherit;max-width:100%}button{cursor:pointer;border:1px solid #5c7877;background:white;
color:#123d39;padding:.5em .8em;border-radius:8px;margin:4px 0}#sample{background:#11594f;color:white}
#metrics,#checks{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,162px),1fr));padding:0;gap:8px;list-style:none}
#metrics div,li{background:white;border-radius:10px;padding:12px;font-size:.9rem}strong{display:block;font-size:1.35rem;font-variant-numeric:tabular-nums}
table{width:100%;border-collapse:collapse;background:white;white-space:nowrap;font-variant-numeric:tabular-nums}td,th{text-align:right;border-bottom:1px solid #dae3df;padding:8px}td:first-child,th:first-child{text-align:left}.scroll{overflow:auto}.ok{color:#0c614b}.hold{color:#903711}
summary{padding:12px 0;cursor:pointer}#status{font-weight:700}label{display:block;margin-top:12px}p{overflow-wrap:anywhere}
</style></head><body><main><small>ITONAMI　／　給与　・　読取専用</small><h1>勤怠と給与の照合</h1>
<p>勤務月の打刻・有休・契約単価から支給額を試算し、支給月の確定結果と比べます。控除は入力済みの値を使います。</p>
<button id="sample">合成例を見る</button> <button id="absent">有休を欠勤に訂正</button> <button id="missing">勤務時間が未記録</button>
<details><summary>手元のデータで照合</summary><label for="source">勤怠と給与の専用JSON（UTF-8・1 MBまで）</label><input id="source" type="file" accept=".json">
<button id="clear">クリア</button></details><p id="status" role="status"></p>
<section id="result" hidden><h2 id="caption"></h2><div id="metrics"></div><p id="detail"></p><ul id="checks"></ul>
<h2>支給項目の試算</h2><div class="scroll" role="region" aria-label="支給項目" tabindex="0"><table><thead><tr><th scope="col">項目</th><th scope="col">時間</th><th scope="col">金額</th></tr></thead><tbody id="part"></tbody></table></div>
<details><summary>日別の打刻と休暇を確認する</summary><div class="scroll" role="region" aria-label="打刻" tabindex="0"><table><thead><tr><th scope="col">勤務日</th><th scope="col">所定</th><th scope="col">時間帯</th><th scope="col">有休</th><th scope="col">欠勤</th></tr></thead><tbody id="records"></tbody></table></div></details></section>
<p>勤務区分と単価は入力した条件に従います。例では月給に有休分を含みます。法定の割増区分や保険料の判定、承認、保存、振込は行いません。</p></main>
<script type="module">${script}</script></body></html>`;
 return {pluginId:"plugin:attendance-preview",resourceId:"res:attendance-preview",resourceUri:"ui://itonami/payroll/attendance.html",
 title:"勤怠と給与の照合",mimeType:"text/html;profile=mcp-app",sandboxPolicy:"allow-scripts",cspPolicy:csp,frameHeightPx:740,htmlSource};
}
