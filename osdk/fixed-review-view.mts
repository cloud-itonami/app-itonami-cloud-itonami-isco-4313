import {readFile} from "node:fs/promises";
import {stripTypeScriptTypes} from "node:module";
import {exampleFixed} from "./fixed-example.mts";
import {reviewFixed} from "./fixed-review.mts";

function preview(){
  const display=(id:string)=>document.getElementById(id)!;
  const show=()=>{
    const data=exampleFixed();
    const select=display("scenario") as HTMLSelectElement;
    const mode=select.value,p=data.pay.result;
    if(mode==="draft")data.register[0].status="draft";
    if(mode==="duplicate"){
      p.populated.push({column:"残業手当(月給)",side:"earning",yen:"14400"});
      p.gross="308800";p.net=p.bank="250800";
    }
    if(mode==="below"||mode==="blank"){
      for(const day of data.sheet.days.slice(0,3))day.segments.pop();
      p.attendance[1].raw="163:00";p.gross="292000";p.net=p.bank="234000";
      if(mode==="blank")p.populated.splice(2,1);else p.populated[2].yen="0";
    }
    if(mode==="outside"){
      data.sheet.days[24].segments=[{from:1320,to:1380,part:"holiday",night:true}];
      p.populated.push({column:"法定休日手当(月給)",side:"earning",yen:"2400"},{column:"深夜残業手当(月給)",side:"earning",yen:"480"});
      p.attendance[0].raw="21";p.attendance[1].raw="167:00";p.gross="297280";p.net=p.bank="239280";
    }
    const message=display("status"),panel=display("panel"),body=display("items");
    panel.hidden=true;body.replaceChildren();message.className="hold";
    const yen=(s:string)=>BigInt(s).toLocaleString("ja-JP")+" 円";
    try{
      // Only the built-in fictitious contract and sheet are available in this resource.
      const r=reviewFixed(data,(office,id,date,doc)=>office==="test-pay"&&id==="c1"&&
        date==="2026-08-25"&&(doc===null||doc==="fixture-contract"));
      message.className=r.matched?"ok":"hold";
      message.textContent=r.matched?"照合一致　勤務時間・支給項目・差引額と支給方法の内訳が一致しました。":
        r.topUpMatches===null?"要確認　超過分が空欄です。0円かどうかは未確認です。":
        "要確認　固定手当と超過分のほかに、対象の残業手当が重複しています。";
      display("time").textContent="実働 "+r.worked/60+" 時間　うち時間外 "+Number(r.covered)/2400+" 時間";
      display("total").textContent=yen(r.net);
      display("gap").textContent="明細の差引額との差（明細 − 試算）　"+yen(String(BigInt(p.net)-BigInt(r.net)));
      const line=(label:string,a:string,b:string|null)=>{
        const tr=document.createElement("tr");
        for(const [i,value] of [label,yen(a),b===null?"未記録":yen(b)].entries()){
          const cell=document.createElement(i?"td":"th");if(!i)cell.setAttribute("scope","row");
          cell.textContent=value;tr.append(cell);
        }
        body.append(tr);
      };
      const get=(key:string)=>p.populated.find(v=>v.column===key)?.yen??null;
      line("基本給",data.terms.base,get("基本給(月給)"));
      line("固定手当",r.guaranteed,get("固定残業手当（みなし）(月給)"));
      line("超過分",r.topUp,get(data.register[0].topUpColumn));
      if(mode==="duplicate")line("残業手当の別計上","0",get("残業手当(月給)"));
      if(mode==="outside"){
        line("休日分",r.priced.holiday,get("法定休日手当(月給)"));
        line("深夜加算",r.priced.night,get("深夜残業手当(月給)"));
      }
      line("総支給",r.gross,p.gross);line("控除（入力値）",p.withheld,p.withheld);line("差引額",r.net,p.net);
      display("note").textContent="時間外 "+yen(r.covered)+" のうち、固定手当を超えた分が "+yen(r.topUp)+"。別に支給する対象外分は "+yen(r.outside)+"。";
      panel.hidden=false;
    }catch{
      message.textContent=mode==="draft"?"照合保留　契約書が草案のため、試算を表示しません。":"照合できません。契約条件と入力を確認してください。";
    }
  };
  display("scenario").addEventListener("change",show);show();
}

export async function fixedReviewView(){
  const sources=await Promise.all(["attendance","pay-terms","fixed-review","fixed-example"].map(async name=>{
    const source=await readFile(new URL("./"+name+".mts",import.meta.url),"utf8");
    return stripTypeScriptTypes(source).replace(/^import \{[^\n]*\} from "\.\/(attendance|pay-terms)\.mts";/gm,"").replace(/^export /gm,"");
  }));
  const script=sources.join("\n")+"\n("+preview.toString()+")();";
  if(/^\s*(import|export)\b|<\/script/i.test(script))throw Error("non-static");
  const cspPolicy="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'";
  const htmlSource=`<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${cspPolicy}"><title>勤怠と固定残業手当の照合</title>
<style>*{box-sizing:border-box}body{background:#f5f6f2;color:#172f33;margin:0;font:16px/1.65 system-ui,sans-serif;font-variant-numeric:tabular-nums}
main{margin:auto;max-width:780px;padding:clamp(15px,4vw,36px)}small{font-weight:700;color:#186353}h1{font-size:clamp(22px,5vw,30px);margin:.4em 0;line-height:1.4}
label,select{display:block;width:100%;font:inherit}select{padding:12px;border:1px solid #697e7c;border-radius:8px;margin-top:4px;background:white;color:#143c3a}
#panel,.ok,.hold{background:white;border-radius:14px;padding:clamp(14px,3vw,24px)}.hold{color:#603709;background:#fff0d1}.ok{background:#d7eee4;color:#064536}
strong{display:block;font-size:1.75rem}#time{color:#176852;margin-top:0}#gap{margin-top:2px}.scroll{overflow:auto}
table{width:100%;border-collapse:collapse;white-space:nowrap}td,th{text-align:right;border-bottom:1px solid #dee5e0;padding:10px}th:first-child{text-align:left}
thead,tr:last-child{background:#eaf4ef}#note{font-size:.94rem}footer{font-size:.88rem;margin-top:20px}</style></head>
<body><main><small>ITONAMI　／　合成例　・　読取専用</small>
<h1>勤怠と固定残業手当の照合</h1>
<p>7月の勤怠と8月25日の明細を比較します。時間外の単価は2,400円、固定手当は12,000円。休日分と深夜加算は固定手当の対象外です。</p>
<label for="scenario">照合するケース</label><select id="scenario">
<option value="above">時間外6時間　固定額を超える</option><option value="below">時間外3時間　固定額以内</option>
<option value="outside">休日の深夜勤務を1時間追加</option><option value="duplicate">残業手当を二重に計上</option>
<option value="blank">超過分の記録が空欄</option><option value="draft">契約書が草案</option></select>
<p role="status" id="status"></p><section hidden id="panel"><p id="time"></p>差引支給額の試算<strong id="total"></strong><p id="gap"></p>
<div class="scroll" role="region" aria-label="照合表" tabindex="0"><table><thead><tr><th scope="col">項目</th><th scope="col">試算</th><th scope="col">明細</th></tr></thead><tbody id="items"></tbody></table></div><p id="note"></p></section>
<footer>架空の勤務区分と単価による動作確認用です。控除は明細の入力値を使います。法定区分・控除額の判定、承認、保存、支払いは行いません。</footer></main>
<script type="module">${script}</script></body></html>`;
  return {pluginId:"plugin:fixed-review",resourceId:"res:fixed-review",resourceUri:"ui://itonami/payroll/fixed-review.html",
    title:"勤怠と固定残業手当の照合",mimeType:"text/html;profile=mcp-app",sandboxPolicy:"allow-scripts",cspPolicy,frameHeightPx:820,htmlSource};
}
