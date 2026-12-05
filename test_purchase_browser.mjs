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
async function wait(expr){for(let i=0;i<100;i++){if(await js(expr))return;await new Promise(r=>setTimeout(r,100))}throw Error("超时 "+expr+" "+await js("document.body.innerText"))}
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
 await click('[data-c=tab][data-v="2"]');await set('ruleFilter','未通过');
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
 await click('[data-c=tab][data-v="2"]');await set("ruleFilter","未通过");
 await wait("activeRule==='采购合同 1|cumulative|PP-A4' && $('desk').innerText.includes('超收 1 箱')");
 await click('[data-c=ref][data-v="2"]');
 await wait("panels[1].n==='入库单 2' && document.querySelector('[data-panel=\"1\"] .source').innerText.endsWith('5')");
 await click('[data-c=jump][data-v="2"]');
 await wait("tab===1 && focusDoc==='入库单 2' && focusKey==='line/PP-A4/qty'");
 await click("[data-c=return]");await wait("tab===2 && panels[1].n==='入库单 2'");
 assert.deepEqual(errors,[]);
 console.log("PASS 分类、补件、逐行双证据、返回规则、要求补核、退回与刷新、历史版本、解锁修正、CSV 下载、四份交接样本、旋转后框选及审核草稿");
}finally{ws.close();await fetch(debug+"/json/close/"+tab.id)}

