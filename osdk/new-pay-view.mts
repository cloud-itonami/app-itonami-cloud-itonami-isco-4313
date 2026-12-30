import {readFile} from "node:fs/promises";
import {stripTypeScriptTypes} from "node:module";
import {payExample} from "./new-pay-example.mts";
import {calculatePay,deductionLabels} from "./new-pay.mts";

function previewPay(){
  const get=(id:string)=>document.getElementById(id)!;
  const field=(id:string)=>get(id) as HTMLInputElement;
  const form=get("pay-form") as HTMLFormElement;
  const money=(value:string)=>BigInt(value).toLocaleString("ja-JP")+" 円";
  function update(){
    const status=get("status"),rows=get("items");
    rows.replaceChildren();get("summary").hidden=true;
    for(const k of ["gross","net","held","hours","hint"])get(k).textContent="";
    const hourly=field("basis").value==="hourly",mode=field("day").value;
    const x=payExample(hourly);
    const n=field("extra").valueAsNumber;
    if(!Number.isInteger(n)||n<0||n>19){
      status.textContent="時間外は0〜19時間の整数で指定してください。";return;
    }
    for(let i=0;i<19;i++){
      const shift=x.sheet.days[i];
      shift.segments=shift.segments.filter(s=>s.part!=="overtime");
      if(i<n)shift.segments.push({from:1080,to:1140,part:"overtime",night:false});
    }
    const last=x.sheet.days[19];
    last.segments=mode==="work"?x.sheet.days[0].segments.filter(s=>s.part!=="overtime"):[];
    last.paid=mode==="leave"?480:0;last.absent=mode==="absent"?480:0;
    if(field("basis").value==="ordinary")x.plan.register=[];
    const missing=[];
    for(const [i,label] of deductionLabels.entries()){
      const v=field("d"+i).value;
      if(!/^(0|[1-9]\d{0,8})$/.test(v))missing.push(label);
      x.plan.deductions[label]=v;
    }
    if(missing.length){status.textContent=missing.join("、")+" の金額を確認してください。控除なしは0円と入力します。";return;}
    try{
      const {pay:{result:r},closed}=calculatePay(x);
      get("hours").textContent=closed.totals.days+"日勤務　実働"+closed.totals.worked/60+"時間　有休残り"+closed.leave/60+"時間";
      get("net").textContent=money(r.net);get("gross").textContent=money(r.gross);
      get("held").textContent=money(r.withheld);
      get("hint").textContent=hourly?"時給1,500円。有休の8時間も同じ単価で計算します。":
        x.plan.register.length?"月給280,000円。時間外のうち12,000円を固定手当で保証し、超えた額だけを加算します。":
          "月給280,000円。時間外は全額を加算し、欠勤は1時間あたり1,800円を引きます。";
      for(const {column,side,yen} of r.populated){
        const tr=document.createElement("tr"),name=document.createElement("th");
        name.scope="row";name.textContent=column;tr.append(name);
        for(const text of [side==="earning"?"支給":"控除",money(yen)]){
          const td=document.createElement("td");td.textContent=text;tr.append(td);
        }
        rows.append(tr);
      }
      get("summary").hidden=false;
      status.textContent="試算した差引支給額は "+money(r.net)+" です。";
    }catch{status.textContent="計算を保留しました。控除の合計と勤務条件を確認してください。";}
  }
  form.addEventListener("submit",e=>{e.preventDefault();update();});
  form.addEventListener("input",update);
  form.addEventListener("change",update);
  get("reset").addEventListener("click",()=>{form.reset();update();});
  update();
}

export async function payPreview(){
  const sources=await Promise.all(["attendance","pay-terms","fixed-review","fixed-example","new-pay","new-pay-example"].map(async name=>{
    const source=await readFile(new URL("./"+name+".mts",import.meta.url),"utf8");
    return stripTypeScriptTypes(source).replace(/^import [^\n]*$/gm,"").replace(/^export /gm,"");
  }));
  const script=sources.join("\n")+"\n("+previewPay.toString()+")();";
  if(/<\/script/i.test(script))throw Error("unexpected script end");
  const defaults=payExample().plan.deductions;
  const controls=deductionLabels.map((name,i)=>`<div><label for="d${i}">${name}</label><input type="text" inputmode="numeric" maxlength="9" name="d${i}" id="d${i}" value="${defaults[name]}"></div>`).join("");
  const cspPolicy="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'";
  const htmlSource=`<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${cspPolicy}"><title>勤怠から給与を試算</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f2f6f4;color:#123833;font:16px/1.55 system-ui,sans-serif}
main{margin:auto;max-width:980px;padding:clamp(14px,3vw,32px)}small,footer{color:#365e57}h1{font-size:1.65rem;margin:.3rem 0}
p{margin:.4rem 0 1rem}.grid,.fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,330px),1fr));gap:16px;align-items:start}
form,section{min-width:0;padding:18px;border:1px solid #c1d9ce;background:#fff;border-radius:16px}
.fields{grid-template-columns:repeat(auto-fit,minmax(min(100%,128px),1fr));gap:10px}
fieldset{min-width:0;border:0;padding:0;margin:18px 0}legend{font-weight:700;padding:8px 0}
label{display:block;font-size:.92rem;margin-top:6px}input,select,button{width:100%;min-height:44px;font:inherit;color:inherit;background:#fff;border:1px solid #65837b;border-radius:8px;padding:8px}
button{cursor:pointer;color:#075b46;background:#e8f6ef;font-weight:650}
:focus-visible{outline:3px solid #bd6100;outline-offset:2px}
dl{margin:0;display:grid;grid-template-columns:auto 1fr;gap:4px 10px}dt,dd{margin:0}dd{text-align:right}
dd,td{font-variant-numeric:tabular-nums}#net{font-size:1.55rem;color:#086049;font-weight:740}#hint{color:#365e57}
#status{background:#deefe7;border-radius:10px;padding:10px 14px;font-weight:600}
.scroll{overflow:auto;max-height:360px}table{border-spacing:0;white-space:nowrap;width:100%;font-size:.91rem;text-align:right}
th,td{padding:7px;border-bottom:1px solid #dfebe4}th{background:white;position:sticky;left:0;text-align:left}
thead th{top:0;left:auto;z-index:1;background:#e6f1ed}thead th:first-child{left:0;z-index:2}
thead th:not(:first-child){text-align:right}footer{margin-top:1rem;font-size:.9rem}
</style></head><body><main>
<small>ITONAMI　／　合成データ　　2026年7月勤務・8月25日支給</small>
<h1>勤怠から給与を試算</h1>
<p>所定は20日、1日8時間です。時間外の単価は2,400円です。勤務条件や控除額を変えると、給与案が更新されます。</p>
<p role="status" id="status"></p>
<div class="grid"><form id="pay-form" aria-label="試算条件" autocomplete="off">
<label for="basis">給与の種類</label><select id="basis" name="basis"><option value="fixed">月給・固定残業手当あり</option><option value="ordinary">月給・固定残業手当なし</option><option value="hourly">時給</option></select>
<div class="fields"><div><label for="extra">時間外（時間）</label><input type="number" min="0" max="19" step="1" value="6" id="extra" name="extra"></div>
<div><label for="day">最後の所定日</label><select id="day" name="day"><option value="work">出勤</option><option value="leave">有休</option><option value="absent">欠勤</option></select></div></div>
<fieldset><legend>指定済みの控除額（円）</legend><div class="fields">${controls}</div></fieldset>
<button type="button" id="reset">初期値に戻す</button></form>
<section id="summary" hidden><dl><dt>差引支給額</dt><dd id="net"></dd><dt>支給合計</dt><dd id="gross"></dd><dt>控除合計</dt><dd id="held"></dd></dl>
<p id="hours"></p><p id="hint"></p>
<div class="scroll" tabindex="0" role="region" aria-label="給与項目の内訳"><table><thead><tr><th scope="col">項目</th><th scope="col">区分</th><th scope="col">金額</th></tr></thead><tbody id="items"></tbody></table></div></section></div>
<footer>架空の勤務条件と控除額を使う見本です。税・保険の法定額は計算していません。個人情報は入力しないでください。保存、承認、通信、支払は行いません。</footer>
</main><script type="module">${script}</script></body></html>`;
  return {pluginId:"plugin:new-pay",resourceId:"res:new-pay",resourceUri:"ui://itonami/payroll/new-pay.html",
    title:"勤怠から給与を試算",mimeType:"text/html;profile=mcp-app",sandboxPolicy:"allow-scripts",cspPolicy,frameHeightPx:940,htmlSource};
}
