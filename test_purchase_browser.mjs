// 测试前启动独立测试数据库和启用本地调试端口的 Edge；详见工作台说明。
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
const base="http://127.0.0.1:18765", debug="http://127.0.0.1:19227";
const tab=await (await fetch(debug+"/json/new?about:blank",{method:"PUT"})).json();
const ws=new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject});
let serial=0;
const pending=new Map(),errors=[];
function call(method,params={}){
 const id=++serial;return new Promise((resolve,reject)=>{
  pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}))
 });
}
ws.onmessage=e=>{
 const r=JSON.parse(e.data);
 if(r.method==="Runtime.exceptionThrown")errors.push(r.params.exceptionDetails.exception?.description);
 if(r.method==="Page.javascriptDialogOpening")call("Page.handleJavaScriptDialog",{accept:true,promptText:"验收 · 办公耗材采购"});
 const p=pending.get(r.id);if(p){pending.delete(r.id);r.error?p.reject(Error(r.error.message)):p.resolve(r.result)}
};
async function js(expression){
 const r=await call("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});
 if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description);return r.result.value
}
async function wait(expr,attempts=100){for(let i=0;i<attempts;i++){if(await js(expr))return;await new Promise(r=>setTimeout(r,100))}throw Error("超时 "+expr+" "+await js("document.body.innerText.slice(0,1400)"))}
async function click(selector){assert(await js("(()=>{const b=document.querySelector("+JSON.stringify(selector)+");if(!b||!b.getClientRects().length||b.disabled)return false;b.click();return true})()"),selector)}
async function set(id,value){await js("(()=>{const el=document.getElementById("+JSON.stringify(id)+");el.value="+JSON.stringify(value)+";el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}))})()")}
try{
 await call("Page.enable");await call("Runtime.enable");
 await call("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:1,mobile:false});
 await call("Page.navigate",{url:base+"/purchase"});await wait("document.readyState==='complete' && typeof api==='function' && !busy");
 await click("#new");await wait("s && !busy && s.pages.length===0");
 const file=(await call("Runtime.evaluate",{expression:"document.getElementById('files')"})).result.objectId;
 await call("DOM.setFileInputFiles",{objectId:file,files:["采购合同","供应商发票","入库单"].map(n=>path.resolve("samples","采购交易",n+".pdf"))});
 await wait("!busy && s.pages.length===4");assert.equal(await js("Object.keys(s.docs).length"),3);
 await click(".picture");await wait("modal!==undefined && $('modal').open");await click("#close");
 await click("[data-c=saveLayout]");await wait("tab===1 && !busy");
 for(const width of [390,960,1440]){
  await call("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:false});
  assert(await js("document.documentElement.scrollWidth<=innerWidth"),"解析页超出窗口 "+width);
  assert(await js("[...document.querySelectorAll('.doc-row small')].every(el=>el.offsetHeight<=Math.ceil(parseFloat(getComputedStyle(el).lineHeight)))"),"目录页数换行 "+width);
 }
 await click('[data-c=doc][data-v="入库单 1"]');
 await wait("document.querySelector('.viewport svg image') && !document.querySelector('.page-load')");
 assert(await js("[...document.querySelectorAll('[data-edit]')].every(el=>el.dataset.edit.startsWith('入库单 1|'))"));
 assert(await js("[...document.querySelectorAll('.original')].every(el=>el.hidden)"));
 await click('[data-c=tab][data-v="2"]');
 await click('[data-c=status][data-v="通过"]');
 assert(await js("[...document.querySelectorAll('.ruleline .badge')].every(el=>el.textContent==='通过') && document.querySelectorAll('.rule-reason').length>0"));
 await click('[data-c=status][data-v="待补核"]');await wait("!panels.length && $('desk').innerText.includes('没有符合条件')");
 await click('[data-c=status][data-v="未通过"]');
 await wait("document.querySelector('.viewport svg image') && !document.querySelector('.page-load')");
 await set("ruleDoc","供应商发票 1");assert.equal(await js("document.querySelectorAll('.rule-reason').length"),1);
 await click('[data-c=status][data-v="未通过"]');
 await js("document.querySelector('[data-c=rule][data-v=\"采购合同 1|入库单 1|line/BK-05/item\"]').click()");
 await wait("panels.length===2 && $('desk').innerText.includes('圆珠笔')");
 await click('[data-c=jump][data-v="1"]');await wait("tab===1 && focusDoc==='入库单 1' && focusKey.endsWith('/item') && document.querySelector('svg rect')!==null");
 await click("[data-c=return]");await wait("tab===2 && panels.length===2");
 await js("document.querySelector('[data-c=rule][data-v=\"供应商发票 1|amount\"]').click()");
 await wait("$('desk').innerText.includes('100.00 元')");
 await js("const d=$('decision');d.value='认可系统结果';d.dispatchEvent(new Event('input',{bubbles:true}))");
 await set("reason","已核对票面与应计总额");await set("note","请供应商核对金额");
 await click("#reject");
 await click('[data-c=finish][data-v="退回"]');await wait("!busy && s.status==='退回'");
 await call("Page.reload");await wait("typeof s!=='undefined' && s?.status==='退回' && !busy && s.note.includes('供应商')");
 await click("#log");await click("[data-c=snapshot]");await wait("$('mb').textContent.includes('已核对票面')");await click("#close");
 await click("#lock");await wait("!busy && s.status==='待审核'");
 await click('[data-c=tab][data-v="1"]');await set("search","含税总额");
 await js("const x=document.querySelector('[data-edit^=供应商发票]');x.focus();x.value='1,060.00';x.dispatchEvent(new Event('input',{bubbles:true}))");
 await click('[data-c=saveFields]');await wait("tab===2 && !busy && s.rules['供应商发票 1|amount'].status==='通过'");
 const downloads=fs.mkdtempSync(path.join(os.tmpdir(),"findoc-ledger-"));
 await call("Browser.setDownloadBehavior",{behavior:"allow",downloadPath:downloads});
 await click('[data-c=export][data-v=rules]');
 let csv;
 for(let i=0;i<50&&!csv;i++){csv=fs.readdirSync(downloads).find(x=>x.endsWith(".csv"));await new Promise(r=>setTimeout(r,100))}
 assert(csv);assert(fs.readFileSync(path.join(downloads,csv),"utf8").includes("系统结果"));
 await click("#examples");await click('[data-c=demo][data-v="2"]');
 await wait("!busy && tab===0 && s.pages.length===5 && s.docs['货权转移证明 1']");
 assert.equal(await js("Object.values(s.rules).filter(r=>r.status!=='通过').length"),0);
 await click("[data-c=pickall]");await click("[data-c=rotate]");await click("[data-c=saveLayout]");
 await wait("tab===1 && !busy && Object.values(s.layout).every(a=>a.rotation===90)");
 await set("search","采购方签章");await click('[data-c=draw]');
 const area=await js("(()=>{const a=document.querySelector('svg').getBoundingClientRect();return {x:a.x+a.width*.3,y:a.y+a.height*.42}})()");
 await call("Input.dispatchMouseEvent",{type:"mousePressed",...area,button:"left",clickCount:1});
 await call("Input.dispatchMouseEvent",{type:"mouseMoved",x:area.x+60,y:area.y+25,buttons:1});
 await call("Input.dispatchMouseEvent",{type:"mouseReleased",x:area.x+60,y:area.y+25,button:"left",clickCount:1});
 await wait("Object.keys(regions).length===1");
 await click("[data-c=saveFields]");
 await wait("tab===2 && !busy && s.docs['采购合同 1'].fields.buyer_seal.manual.box.length===4");
 await click('[data-c=section][data-v="信息录入"]');await set("info","收货回执已核对");await click("[data-c=draft]");
 await wait("!busy && s.info==='收货回执已核对'");
 await click("#examples");await click('[data-c=demo][data-v="3"]');
 await wait("!busy && s.docs['入库单 2'] && s.rules['采购合同 1|cumulative|PP-A4']");
 await click('[data-c=tab][data-v="2"]');await click('[data-c=status][data-v="未通过"]');
 await wait("activeRule==='采购合同 1|cumulative|PP-A4' && $('desk').innerText.includes('超收 1 箱')");
 await click('[data-c=ref][data-v="2"]');
 await wait("panels[1].n==='入库单 2' && document.querySelector('[data-panel=\"1\"] .source').innerText.endsWith('5')");
 await click('[data-c=jump][data-v="2"]');
 await wait("tab===1 && focusDoc==='入库单 2' && focusKey==='line/PP-A4/qty'");
 await click("[data-c=return]");await wait("tab===2 && panels[1].n==='入库单 2'");
 await click('[data-c=tab][data-v="1"]');
 await click('[data-c=doc][data-v="供应商发票 1"]');await set("search","税额");
 await click('[data-c=erase]');await wait("document.querySelector('[data-edit]').value==='' && document.querySelector('.original').hidden===false");
 await click('[data-c=saveFields]');await wait("tab===2 && !busy");
 await click('[data-c=status][data-v="待补核"]');await wait("document.querySelector('.rule-reason') && filteredRules().every(([,r])=>r.status==='待补核')");
 if(process.argv.includes("--bulk")){
  const folder=path.resolve("data","批量样本");
  const files=fs.readdirSync(folder).filter(n=>/^DEMO-\d{3}-.+\.pdf$/.test(n)).sort().map(n=>path.join(folder,n));
  assert.equal(files.length,120);
  await click("#new");await wait("!busy && s.pages.length===0");
  const input=(await call("Runtime.evaluate",{expression:"$('files')"})).result.objectId;
  const start=Date.now();
  await call("DOM.setFileInputFiles",{objectId:input,files});
  await wait("!busy && s.pages.length===160",1200);
  const elapsed=(Date.now()-start)/1000;
  assert.equal(await js("Object.keys(s.docs).length"),120);
  assert.equal(await js("Object.keys(s.rules).length"),1040);
  const expected=[];
  for(let n=4;n<=40;n+=4)expected.push("供应商发票 "+n+"|amount","入库单 "+n+"|qty|BK-05","采购合同 "+n+"|入库单 "+n+"|line/BK-05/item");
  assert.deepEqual(await js("Object.keys(s.rules).filter(k=>s.rules[k].status!=='通过').sort()"),expected.sort());
  assert.equal(await js("Object.values(s.rules).filter(r=>r.status==='未通过').length"),30);
  await click('[data-c=tab][data-v="2"]');await click('[data-c=section][data-v="单据汇总"]');
  await click('[data-c=docStatus][data-v="通过"]');
  assert(await js("document.querySelector('[data-c=docStatus][aria-pressed=true]').textContent.includes('90 份')"));
  await click('[data-c=docStatus][data-v="未通过"]');await click('[data-c=p][data-v="1"]');
  assert.equal(await js("pg[2]"),2);
  assert(await js("document.querySelector('[data-c=docStatus][aria-pressed=true]').textContent.includes('30 份')"));
  await click('[data-c=docRules]');await wait("ruleDoc && document.querySelector('.rule-reason') && filteredRules().every(([,r])=>r.refs.some(([n])=>n===ruleDoc))");
  await click('[data-c=tab][data-v="0"]');
  const rev=await js("s.rev");
  await call("DOM.setFileInputFiles",{objectId:input,files});
  await wait("!busy && $('msg').textContent.includes('重复 120 份')",1200);
  assert.equal(await js("s.rev"),rev);
  await click('[data-c=tab][data-v="1"]');await set("search","签发日期");
  assert.equal(await js("s.docs['入库单 1'].fields.issued.value"),"2026-12-04");
  await click("[data-c=candidate]");const first=await js("document.querySelector('.viewer rect').getAttribute('y')");
  await click('[data-c=candidate][data-v$="|1"]');
  assert.notEqual(await js("document.querySelector('.viewer rect').getAttribute('y')"),first);
  console.log("PASS 120 PDFs, 160 pages, 1040 rules, 30 expected findings, duplicate replay and evidence switch · "+elapsed+" s");
 }
 assert.deepEqual(errors,[]);
 console.log("PASS 分类、补件、逐行双证据、返回规则、要求补核、退回与刷新、历史版本、解锁修正、CSV 下载、四份交接样本、旋转后框选及审核草稿");
}finally{ws.close();await fetch(debug+"/json/close/"+tab.id)}

