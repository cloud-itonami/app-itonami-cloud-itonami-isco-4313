import {readFile} from "node:fs/promises";
import {stripTypeScriptTypes} from "node:module";
import {createHash} from "node:crypto";
import {filingReport,type FilingEvent,type FilingScope} from "./filing-history.mts";
import {reconcileFilings,type FilingRegister} from "./filing-reconcile.mts";
import {filingExample,registerExample} from "./filing-example.mts";

type FileInput={format:string;scope:FilingScope;events:FilingEvent[];register?:FilingRegister};

function mount(sample:FileInput,examples:Record<string,FilingRegister>){
  const el=(id:string)=>document.getElementById(id)!;
  const source=el("source") as HTMLInputElement,steps=el("steps") as HTMLSelectElement;
  const result=el("result"),status=el("status");
  const flow={adjustment:"年末調整",join:"入社",leave:"退職",annual:"年度更新",regular:"定時決定","ad-hoc":"随時改定"};
  const label={request:"依頼",reminder:"催促",submitted:"提出",corrected:"修正",reviewed:"確認",issued:"源泉徴収票の配布",
    received:"到達",error:"エラー",returned:"返戻",completed:"処理完了",document:"公文書の記録"};
  const next={request:"提出を確認",reminder:"提出を確認",submitted:"会社確認待ち",corrected:"修正後の再確認待ち",
    reviewed:"配布状況を確認",issued:"配布記録あり",received:"結果を確認",error:"原因を確認",returned:"修正と再提出を確認",
    completed:"公文書を確認",document:"公文書の記録あり"};
  let turn=0;
  function clear(){
    turn++;result.hidden=true;status.textContent="";
    el("review").hidden=true;
    for(const id of ["cases","timeline","metrics","caption","roster","links","summary","reviewTime"])el(id).replaceChildren();
  }
  function row(id:string,values:string[]){
    const tr=document.createElement("tr");
    values.forEach((v,i)=>{
      const item=document.createElement(i?"td":"th");
      if(i===0)item.setAttribute("scope","row");
      item.textContent=v;tr.append(item);
    });
    el(id).append(tr);
  }
  function show(file:FileInput,title:string){
    const reviewed=file.format==="filing.review.v1";
    if((!reviewed&&file.format!=="filing.history.v1")||reviewed!==!!file.register||!file.scope||!Array.isArray(file.events))throw Error("format");
    const r=filingReport(file.scope,file.events);
    const dupe=new Set(r.possibleDuplicates);
    if(file.register){
      const review=reconcileFilings(file.scope,file.events,file.register),t=review.totals;
      const local=(utc:string)=>new Date(Date.parse(utc)+32400000).toISOString().slice(0,16).replace("T"," ");
      el("reviewTime").textContent="照合時点　"+local(review.asOf)+"（日本時間）";
      const stats=[["対象",t.expected],["最終記録あり",t.evidenced],["処理中",t.pending],["履歴なし",t.missing],
        ["一覧にない案件",t.unlisted],["確認日到来",t.due],["未対応の通知",t.unlinked],["旧版の通知",t.prior]];
      for(const [name,count] of stats){
        const item=document.createElement("div"),term=document.createElement("dt"),n=document.createElement("dd");
        term.textContent=String(name);n.textContent=String(count);item.append(term,n);el("summary").append(item);
      }
      for(const c of review.cases){
        const action=c.status==="unlisted"?"対象一覧と照合":!c.kind?"原本・提出状況を確認":next[c.kind];
        const date=c.followUp?local(c.followUp):"未設定";
        row("roster",[c.caseId,flow[c.flow],c.kind?label[c.kind]:"履歴なし",action,
          c.due==="na"?"—":c.due==="due"?"確認日到来　"+date:date,c.attempt??"—"]);
      }
      if(!review.cases.length)row("roster",["対象なし","—","—","対象一覧を確認","—","—"]);
      for(const n of review.notices)row("links",[n.notice,n.record??"—",n.caseId??"—",n.attempt??"—",
        n.revision==="prior"?"旧版・前回":n.revision==="current"?"現在の版":"未対応",n.possibleDuplicate?"候補":"—"]);
      if(!review.notices.length)row("links",["通知なし","—","—","—","—","—"]);
      el("review").hidden=false;
    }
    el("caption").textContent=title+"　／　"+file.scope.office+"　／　"+(file.scope.year??"年不明");
    el("metrics").textContent="通知 "+r.notices+" 通　重複候補 "+dupe.size+" 通　画面不明 "+r.unlinked+" 通";
    for(const c of r.cases)row("cases",[c.caseId,flow[c.flow],String(c.revisions),label[c.kind],next[c.kind]]);
    if(!r.cases.length)row("cases",["対象なし","—","—","—","通知からは確定しません"]);
    for(const e of r.events){
      const time=new Date(Date.parse(e.at)+32400000).toISOString().slice(0,19).replace("T"," ");
      row("timeline",[e.id,time,flow[e.flow],e.origin==="notice"?(dupe.has(e.id)?"通知・重複候補":"通知"):"記録",
        label[e.kind],e.screen??"不明",e.caseId??"—",e.attempt??"—",e.previous??"—"]);
    }
    status.textContent="履歴 "+r.events.length+" 件　／　記録のある手続き "+r.cases.length+" 件";
    result.hidden=false;
  }
  const example=()=>{
    clear();source.value="";
    show({...sample,register:examples[steps.value],events:sample.events.slice(0,Number(steps.value))},"合成例");
  };
  steps.onchange=example;el("sample").onclick=example;
  el("clear").onclick=()=>{clear();source.value="";status.textContent="表示を消去しました。";};
  source.onchange=async()=>{
    clear();const token=turn,file=source.files?.[0];if(!file)return;
    try{
      if(file.size>2000000)throw Error("size");
      const bytes=await file.arrayBuffer();
      if(turn!==token)return;
      show(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes)),"読込ファイル");
    }catch{
      if(turn===token){clear();status.textContent="読込保留。形式、容量、法人、年、以前の記録とのつながりを確認してください。";}
    }
  };
  example();
}

export async function filingView(){
  const {scope,events}=filingExample(s=>createHash("sha256").update(s).digest("hex"));
  const fixture={format:"filing.review.v1",scope,events};
  const examples=Object.fromEntries([4,9,11,15].map(n=>[n,registerExample(n)]));
  const raw=await readFile(new URL("./filing-history.mts",import.meta.url),"utf8");
  const checks=await readFile(new URL("./filing-reconcile.mts",import.meta.url),"utf8");
  const js=stripTypeScriptTypes(raw+"\n"+checks.replace(/^import .*?;\n/,"")).replace(/^export /gm,"")+
    "\n("+mount.toString()+")("+JSON.stringify(fixture)+","+JSON.stringify(examples)+");";
  if(/^\s*(import|export)\b|<\/script/i.test(js))throw Error("non-static");
  const cspPolicy="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'";
  const htmlSource=`<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${cspPolicy}">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>年末調整と社会保険の履歴</title><style>
*{box-sizing:border-box}body{background:#f5f6f2;color:#152f34;font:16px/1.65 system-ui,sans-serif;margin:0;font-variant-numeric:tabular-nums}
main{max-width:1024px;margin:auto;padding:clamp(16px,4vw,42px)}small,summary{font-weight:700;color:#176451}
h1,h2{line-height:1.4;margin:.45em 0}h1{font-size:clamp(22px,4vw,31px)}h2{font-size:1.1rem}
button,input,select{font:inherit;color:inherit;max-width:100%;padding:9px;border:1px solid #789290;border-radius:8px;background:white}
select,button,summary{cursor:pointer}label{display:block;margin-top:12px}input{display:block}
button{margin:6px 0}#sample{background:#0c594a;color:white}#status{background:#e2efe9;border-radius:10px;padding:13px;font-weight:700}
.scroll{overflow:auto;max-block-size:min(420px,64vh);border:1px solid #dae3df;border-radius:12px}
table{width:100%;border-collapse:separate;border-spacing:0;white-space:nowrap;background:white;font-size:.92rem}
td,th{text-align:left;border-block-end:1px solid #e0e7e3;padding:10px}thead{position:sticky;inset-block-start:0;background:#deede6;z-index:2}
tbody th{position:sticky;inset-inline-start:0;background:white}tbody tr:nth-child(even) td,tbody tr:nth-child(even) th{background:#f1f7f4}
caption{text-align:left;font-weight:700;padding:10px}details{margin:12px 0}footer{font-size:.92rem;margin-top:1em}p{overflow-wrap:anywhere}
#summary{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,10rem),1fr));gap:8px}
#summary div{padding:10px 14px;border:1px solid #ceded9;background:white;border-radius:10px}
#summary dt{font-size:.91rem}#summary dd{margin:0;color:#065147;font-weight:700;font-size:1.45rem}
#review{border-block:1px solid #c5d6d3;padding-bottom:1rem;margin-block:1rem}
#review .scroll{margin-block:.8rem}
:focus-visible{outline:3px solid #a45422;outline-offset:2px}
</style></head><body><main><small>ITONAMI　／　手続き履歴　・　読取専用</small>
<h1>年末調整と社会保険の履歴</h1>
<p>通知は残し、手続きの状態は元の記録からたどります。同じ画面・同じ種類で1秒以内に届いた通知は重複候補として表示します。</p>
<label for="steps">合成例の時点</label><select id="steps">
<option value="4">通知のみ</option><option value="9">申告書の訂正・申請の返戻</option><option value="11">再提出後の処理完了・公文書待ち</option>
<option selected value="15">公文書の記録・別の申請でエラー</option></select>
<button id="sample">合成例を表示</button> <button id="clear">消去</button>
<details><summary>端末内の履歴ファイルを確認</summary><label for="source">専用JSON（UTF-8、2 MBまで）</label><input type="file" id="source" accept=".json"></details>
<p role="status" id="status"></p><section id="result" hidden><h2 id="caption"></h2><p id="metrics"></p>
<section id="review" hidden><h2>対象一覧との照合</h2><p id="reviewTime"></p><dl id="summary"></dl>
<p>「履歴なし」は対象一覧に該当する記録がない状態です。提出の有無は原本で確認してください。確認日は社内の予定です。</p>
<div class="scroll" tabindex="0" role="region" aria-labelledby="rt"><table><caption id="rt">対象別の記録と次の確認</caption><thead><tr>
<th scope="col">案件</th><th scope="col">手続き</th><th scope="col">記録</th><th scope="col">確認事項</th><th scope="col">社内確認日（日本時間）</th><th scope="col">版・試行</th>
</tr></thead><tbody id="roster"></tbody></table></div>
<details open><summary>通知と原本の対応</summary><p>対応表にある組み合わせだけを表示します。旧版への通知や重複候補も残します。</p>
<div class="scroll" tabindex="0" role="region" aria-labelledby="nt"><table><caption id="nt">通知から記録をたどる</caption><thead><tr>
<th scope="col">通知</th><th scope="col">記録</th><th scope="col">案件</th><th scope="col">版・試行</th><th scope="col">対応</th><th scope="col">重複</th>
</tr></thead><tbody id="links"></tbody></table></div></details></section>
<div class="scroll" tabindex="0" role="region" aria-labelledby="ct"><table><caption id="ct">手続き別の最新記録</caption>
<thead><tr><th scope="col">識別子</th><th scope="col">手続き</th><th scope="col">版・試行数</th><th scope="col">最新記録</th><th scope="col">確認事項</th></tr></thead><tbody id="cases"></tbody></table></div>
<p>同じ手続き画面でも申請ごとに分け、訂正前の確認を新しい版に引き継ぎません。</p>
<div class="scroll" tabindex="0" role="region" aria-labelledby="mt"><table><caption id="mt">通知と記録の時系列</caption><thead><tr>
<th scope="col">履歴ID</th><th scope="col">日時（日本時間）</th><th scope="col">手続き</th><th scope="col">出典</th><th scope="col">内容</th>
<th scope="col">画面</th><th scope="col">案件</th><th scope="col">版・試行</th><th scope="col">直前の履歴</th></tr></thead><tbody id="timeline"></tbody></table></div></section>
<footer>この画面では入力の形式と履歴のつながりを検査します。原本と対象一覧の承認はホスト側で確認します。この画面ではファイルの真正性は確認できません。申請、承認、送信、保存は行いません。</footer></main>
<script type="module">${js}</script></body></html>`;
  return {pluginId:"plugin:filing-history",resourceId:"res:filing-history",resourceUri:"ui://itonami/payroll/filings.html",title:"年末調整と社会保険の履歴",
    mimeType:"text/html;profile=mcp-app",sandboxPolicy:"allow-scripts",cspPolicy,frameHeightPx:800,htmlSource};
}
