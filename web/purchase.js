"use strict";
const $=id=>document.getElementById(id);
const kinds=["采购合同","供应商发票","入库单","出库单","货权转移证明","附件"], tabs=["分类","解析","审核"];
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const btn=(title,cmd,val="",disabled=false)=>'<button data-c="'+esc(cmd)+'" data-v="'+esc(val)+'" '+(disabled?'disabled':'')+'>'+esc(title)+'</button>';
const opts=(items,value)=>items.map(v=>'<option '+(String(v)===String(value)?'selected':'')+'>'+esc(v)+'</option>').join("");
const sel=(id,items,value)=>'<select id="'+id+'" aria-label="'+esc(id)+'">'+opts(items,value)+'</select>';
const clone=v=>structuredClone(v);
let cid=0,s,tab=0,busy=false,layout,edits={},opinions,info,note,focusDoc,focusKey,activeRule,returnTo;
let regions={}, drawing=null;
let ruleDoc="",parseDoc="";
let docStatus="全部结果";
let selected=new Set(),kindFilter="全部",fieldKind="全部",ruleKind="全部",fieldFilter="全部字段",ruleFilter="全部结果",query=["","",""],pg=[1,1,1],size=[24,10,10],tile=165,updated=false,section="规则结果";
let panels=[],dirty=false,expanded=true,groupKind=kinds[0],groupNum=1,uploadOrder=true;
const locked=()=>["通过","退回"].includes(s?.status);
function msg(v){$("msg").textContent=v}
function mark(){dirty=true;$("dirty").textContent="有未保存的修改"}
function confirmLeave(){return !dirty||confirm("有未保存修改。放弃这些修改并继续？")}
window.addEventListener("beforeunload",e=>{if(dirty){e.preventDefault();e.returnValue=""}});
async function api(path,options){const r=await fetch("/api/purchases"+path,options);const v=await r.json();if(!r.ok)throw Error(v.error);return v}
const json=v=>({method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(v)});
async function run(fn){if(busy)return;busy=true;document.querySelector("main").inert=document.querySelector("header").inert=true;
  try{await fn()}catch(e){msg("操作未完成："+e.message)}finally{busy=false;document.querySelector("main").inert=document.querySelector("header").inert=false}}
async function list(){const rows=await api("");$("cases").replaceChildren(...rows.map(x=>new Option("#"+x.id+" · "+x.name,x.id)));return rows}
async function load(id){const next=await api("/"+id);cid=id;s=next;layout=clone(s.layout);edits={};regions={};drawing=null;opinions=clone(s.opinions);info=s.info;note=s.note;dirty=false;$("dirty").textContent="";selected.clear();
 if(!s.docs[focusDoc])focusDoc=Object.keys(s.docs)[0];if(!s.docs[focusDoc]?.fields[focusKey])focusKey=Object.keys(s.docs[focusDoc]?.fields||{})[0];
 if(!s.rules[activeRule])activeRule=Object.keys(s.rules).find(k=>s.rules[k].status==="未通过")||Object.keys(s.rules)[0];
 $("cases").value=id;location.hash=id;panels=[];render()}
async function commit(action,payload={},after){await api("/"+cid+"/"+action,json({...payload,rev:s.rev}));if(after)after();await load(cid);msg("已保存 · "+s.history[0].action)}
function resetView(){docStatus="全部结果";ruleDoc=parseDoc="";tab=0;focusDoc=focusKey=activeRule=returnTo=null;pg=[1,1,1];query=["","",""];kindFilter=fieldKind=ruleKind="全部";ruleFilter="全部结果";fieldFilter="全部字段";updated=false;section="规则结果"}
$("new").onclick=()=>run(async()=>{if(!confirmLeave())return;const name=prompt("这笔采购的交易名称");if(!name?.trim())return;const r=await api("",json({name}));resetView();await list();await load(r.id);msg("请补充上传这笔交易的材料。")});
$("cases").onchange=()=>{const id=+$("cases").value;$("cases").value=cid;if(confirmLeave())run(async()=>{resetView();await load(id);msg("已打开交易")})};
$("files").onchange=e=>{const files=[...e.target.files];e.target.value="";if(files.length)run(()=>importFiles(files))};
async function importFiles(files){
 const results=[],limit=12*1024*1024,progress=$("importProgress");
 let rev=s.rev,chunk=[],bytes=0;
 progress.max=files.length;progress.value=0;progress.hidden=false;
 async function submit(){
  if(!chunk.length)return;
  msg("正在解析第 "+(results.length+1)+"–"+(results.length+chunk.length)+" 份，共 "+files.length+" 份");
  const form=new FormData();
  for(const f of chunk)form.append("file",f,encodeURIComponent(f.name));
  const batch=await api("/"+cid+"/batch",{method:"POST",headers:{"X-Version":String(rev)},body:form});
  rev=batch.rev;results.push(...batch.files);progress.value=results.length;chunk=[];bytes=0;
 }
 let stopped="";
 try{
  for(const f of files){
   if(chunk.length===16||bytes+f.size>limit)await submit();
   if(f.size>limit){results.push({name:f.name,status:"失败",reason:"单份文件超过 12 MB"});continue}
   chunk.push(f);bytes+=f.size;
  }
  await submit();
 }catch(err){stopped=err.message}
 finally{progress.hidden=true}
 await load(cid);
 const failed=results.filter(r=>r.status==="失败"),added=results.filter(r=>r.status==="已导入").length;
 let summary="新增 "+added+" 份，重复 "+results.filter(r=>r.status==="重复").length+" 份，失败 "+failed.length+" 份。";
 if(stopped)summary+="还有 "+(files.length-results.length)+" 份待核实，可重新选择原批次。"+stopped;
 msg(summary);
 if(failed.length||stopped)modal("导入结果","<p>"+esc(summary)+"</p>"+failed.map(r=>"<p>"+esc(r.name)+" · "+esc(r.reason)+"</p>").join(""));
}
function modal(title,html){$("mt").textContent=title;$("mb").innerHTML=html;if(!$("modal").open)$("modal").showModal()}
$("examples").onclick=()=>modal("用虚构材料新建一笔交易","<p>办公耗材采购含合同、发票和入库单，可以演示金额与商品行差异。</p>"+btn("载入办公耗材采购","demo",1)+"<p>到货交接含出库单和货权证明，发票金额位于表格中。</p>"+btn("载入到货交接","demo",2)+"<p>分批到货含两张不同日期的入库单。两次单独收货都未超订单，合计超收一箱。</p>"+btn("载入分批到货","demo",3));
$("close").onclick=()=>$("modal").close();
$("config").onclick=()=>modal("采购交易 · 审核配置","<p>先按合同编号关联票据，再按商品编码核对名称、单位与本次收货数量。同合同出现多批入库后，按商品编码累计实收数量；单号重复或单位不一致时暂停累计。一个编码有多条候选明细或合同编号无法唯一匹配时，转为待补核。</p><p>发票另查七项关键字段、未税加税额、同交易内重复票号。合同检查人民币大小写金额以及发票与交付凭证是否齐备。签章支持人工框选，不作印鉴真伪判断。</p><p>页码和坐标来自上传原件，完成审核后锁定交易。解锁会增加一个历史版本。</p>");
$("log").onclick=()=>modal("历史版本与处理记录",s.history.map(h=>'<p>'+btn("查看版本 "+h.rev,"snapshot",h.rev)+"　"+esc(h.action)+" · "+esc(new Date(h.at).toLocaleString())+'</p>').join(""));
$("lock").onclick=()=>run(()=>commit("unlock"));
function paged(items){const max=Math.max(1,Math.ceil(items.length/size[tab]));pg[tab]=Math.max(1,Math.min(max,pg[tab]));return items.slice((pg[tab]-1)*size[tab],pg[tab]*size[tab])}
function pager(count){const max=Math.max(1,Math.ceil(count/size[tab]));return '<div class="pages"><small>共 '+count+' 条</small>'+btn("上一页","p",-1,pg[tab]<=1)+pg[tab]+'/'+max+btn("下一页","p",1,pg[tab]>=max)+sel("per",[5,10,24,50],size[tab])+'<input id="goto" type="number" min="1" max="'+max+'" value="'+pg[tab]+'" aria-label="跳至页码">'+btn("跳页","goto")+"</div>"}
function render(){
 $("start").hidden=true;$("bar").hidden=false;$("ident").textContent="交易 #"+cid+" · 第 "+s.rev+" 版";$("name").textContent=s.name;$("state").textContent=s.status;$("lock").hidden=!locked();
 $("tabs").innerHTML=tabs.map((v,i)=>btn(v,"tab",i)).join("");$("tabs").children[tab].className="current";
 const root=$("desk");root.className=["classify","parse","audit"][tab];
 if(tab===0)classify();else if(tab===1)parse();else {
  audit();
  for(const button of root.querySelectorAll('[data-c="section"]'))button.setAttribute("aria-pressed",button.dataset.v===section);
 }
}
function url(pid){return "/api/purchases/"+cid+"/page/"+pid}
function classify(){const filtered=s.pages.filter(p=>kindFilter==="全部"||layout[p.id].kind===kindFilter);
 if(!uploadOrder)filtered.sort((a,b)=>kinds.indexOf(layout[a.id].kind)-kinds.indexOf(layout[b.id].kind)||layout[a.id].group-layout[b.id].group);
 $("desk").innerHTML='<section class="panel"><div class="heading"><h2>材料分类</h2>'+'<label><input type="checkbox" id="uploadOrder" '+(uploadOrder?'checked':'')+'> 按上传顺序显示</label>'+sel("kindFilter",["全部",...kinds],kindFilter)+'</div><div class="papergrid" style="--tile:'+tile+'px">'+paged(filtered).map(p=>{
 const a=layout[p.id];return '<article><button class="picture" data-c="preview" data-v="'+p.id+'"><img loading="lazy" alt="查看原始第 '+p.page+' 页" style="transform:rotate('+a.rotation+'deg)" src="'+url(p.id).replace("/page/","/thumb/")+'"></button><label><input type="checkbox" data-pick="'+p.id+'" '+(selected.has(p.id)?'checked':'')+'> '+esc(a.kind)+' '+a.group+'</label><small>'+esc(p.file)+' · 原始第 '+p.page+' 页</small><div class="strip"><select aria-label="本页类别" data-kind="'+p.id+'" '+(locked()?'disabled':'')+'>'+opts(kinds,a.kind)+'</select><input class="group" type="number" aria-label="本页组号" data-group="'+p.id+'" min="1" max="999" value="'+a.group+'" '+(locked()?'disabled':'')+'></div></article>'}).join("")+'</div>'+(!filtered.length?"<p>当前没有材料页。</p>":"")+pager(filtered.length)+'</section><aside class="panel spaced"><h2>页面归属</h2><p>选择页后设置类别和组号。同类别、同组号的页会解析为一份单据。</p><p>已选 '+selected.size+' 页 / 共 '+s.pages.length+' 页</p><div>'+btn("全选筛选结果","pickall")+btn("清空","clear")+'</div>'+sel("groupKind",kinds,groupKind)+' <label>组号 <input class="group" id="groupNum" type="number" min="1" max="999" value="'+groupNum+'"></label><div>'+btn("应用到选中页","assign","",locked()||!selected.size)+btn("旋转 90°","rotate","",locked()||!selected.size)+'</div><hr>'+btn("缩小","shrink")+btn("放大","grow")+btn("重置显示","reset")+'<hr>'+btn("补充上传","upload","",locked())+btn("保存分类并解析","saveLayout","",locked()||!s.pages.length)+btn("重跑解析","rerun","",locked()||!s.pages.length)+'</aside>'}
function search(){return '<input type="search" id="search" aria-label="按名称搜索" placeholder="按名称搜索" value="'+esc(query[tab])+'">'}
function references(name,key){
 const f=s.docs[name]?.fields[key],manual=regions[name+"|"+key]||f?.manual;
 return manual?[manual,...(f?.evidence||[])]:f?.evidence||[]
}
function viewAt(n,k,ev=0){const e=references(n,k)[ev];return {n,k,ev,pid:e?.pid||s.docs[n]?.pages[0],zoom:100}}
function viewer(p,i){if(!p)return '<section class="panel">暂无可查看的原件。</section>';
 const d=s.docs[p.n],page=s.pages.find(v=>v.id===p.pid),f=d.fields[p.k],ev=references(p.n,p.k)[p.ev],box=ev?.pid===p.pid && ev.box;
 const w=page.width,h=page.height,r=layout[p.pid].rotation;
 const turn={0:"",90:"translate("+h+" 0) rotate(90)",180:"translate("+w+" "+h+") rotate(180)",270:"translate(0 "+w+") rotate(270)"}[r];
 const vw=r%180?h:w,vh=r%180?w:h;
return '<section class="panel viewer" data-panel="'+i+'"><h2>'+esc(p.n)+'</h2><small>'+esc(page.file)+' · 原始第 '+page.page+' 页</small><div class="strip">'+btn("‹","prev",i,d.pages[0]===p.pid)+btn("›","next",i,d.pages.at(-1)===p.pid)+btn("−","minus",i)+btn("＋","plus",i)+btn("适宽","fit",i)+btn("全屏","full",i)+'</div><div class="viewport"><span class="page-load" role="status">正在加载原件…</span><svg style="width:'+p.zoom+'%" viewBox="0 0 '+vw+' '+vh+'" role="img" aria-label="原件及证据位置"><g transform="'+turn+'"><image onload="pageLoaded(this)" onerror="pageFailed(this)" href="'+url(p.pid)+'" width="'+w+'" height="'+h+'"/>'+(box?'<rect x="'+box[0]+'" y="'+box[1]+'" width="'+(box[2]-box[0])+'" height="'+(box[3]-box[1])+'" fill="#ffce4850" stroke="#c28213" stroke-width="1.5"/>':'')+'</g></svg></div><p class="source">'+esc(f?.label||p.k)+' · '+esc(ev?("原始第 "+ev.page+" 页 · "+ev.raw):"未找到可定位原文")+'</p><small class="adopted">本次审核值：'+esc((edits[p.n+"|"+p.k]??f?.value)||"待核实")+'</small></section>'}
function pageLoaded(image){
 const area=image.closest(".viewport");if(!area)return;
 area.querySelector(".page-load")?.remove();
 const rect=area.querySelector("rect");
 if(rect){
  const a=area.getBoundingClientRect(),b=rect.getBoundingClientRect();
  if(b.top<a.top||b.bottom>a.bottom)area.scrollTop+=b.top-a.top-(area.clientHeight-b.height)/2;
  if(b.left<a.left||b.right>a.right)area.scrollLeft+=b.left-a.left-(area.clientWidth-b.width)/2;
 }
}
function pageFailed(image){
 const status=image.closest(".viewport")?.querySelector(".page-load");
 if(status)status.textContent="原件加载失败，请点击适宽重试。";
}
function replaceViewer(i){const old=document.querySelector('[data-panel="'+i+'"]');if(old){const html=viewer(panels[i],i);if(old===document.fullscreenElement){const tmp=document.createElement("template");tmp.innerHTML=html;old.replaceChildren(...tmp.content.firstElementChild.childNodes)}else old.outerHTML=html;}const area=document.querySelector('[data-panel="'+i+'"] .viewport');const rect=area?.querySelector("rect");
 if(rect){const a=area.getBoundingClientRect(),b=rect.getBoundingClientRect();area.scrollTop+=b.top-a.top-area.clientHeight/2;area.scrollLeft+=b.left-a.left-Math.max(8,(area.clientWidth-b.width)/2)}}
function allFields(){return Object.entries(s.docs).flatMap(([n,d])=>Object.entries(d.fields).map(([k,f])=>({n,k,f})))}
function fieldRows(){return allFields().filter(({n,f})=>(!parseDoc||n===parseDoc)&&(fieldKind==="全部"||s.docs[n].kind===fieldKind)&&f.label.includes(query[1])&&(fieldFilter==="全部字段"||fieldFilter==="非空字段"&&f.value||fieldFilter==="待确认"&&!f.value||fieldFilter==="人工修正"&&f.value!==f.base))}
function fieldGroups(){
 const groups=new Map();
 for(const row of fieldRows()){
  const prefix=row.k.includes("/")?row.k.slice(0,row.k.lastIndexOf("/")):row.k;
  const id=row.n+"|"+prefix;
  if(!groups.has(id))groups.set(id,[]);
  groups.get(id).push(row);
 }
 return [...groups.values()];
}
function fieldCard({n,k,f}){
 const id=n+"|"+k,refs=references(n,k),active=n===focusDoc&&k===focusKey;
 const value=edits[id]??f.value,label=k.includes("/")?f.label.split(" · ").at(-1):f.label;
 const sources=refs.length>1?'<div class="sources"><small>查看原文位置</small>'+refs.map((x,i)=>btn("第 "+x.page+" 页 · 位置 "+(i+1),"candidate",id+"|"+i)).join("")+'</div>':"";
 return '<div class="evidence '+(active?"active":"")+'" data-field="'+esc(id)+'"><label>'+esc(label)+
  '<input type="text" aria-label="'+esc(f.label)+'" data-edit="'+esc(id)+'" value="'+esc(value)+'" placeholder="待核实" '+(locked()?'readonly':'')+'></label>'+
  '<small class="original" '+(value===f.base?'hidden':'')+'>系统识别：'+esc(f.base||"无")+'</small>'+sources+
  '<div class="field-actions">'+btn("查看原文","evidence",id,!refs.length)+btn("手动框选","draw",id,locked())+
  btn("标为待核实","erase",id,locked()||!value)+'</div></div>';
}
function directory(){
 return '<aside class="panel directory"><h2>单据目录</h2>'+'<button data-c="allDocs" aria-pressed="'+(!parseDoc)+'">全部单据</button>'+
 Object.entries(s.docs).map(([n,x])=>'<button class="doc-row" data-c="doc" data-v="'+esc(n)+'" aria-pressed="'+(parseDoc===n)+'"><span>'+esc(n)+'</span><small>'+x.pages.length+' 页</small></button>').join("")+'</aside>';
}
function fieldGroup(group){
 const {n,k,f}=group[0],item=k.includes("/");
 const title=item?n+" · 商品明细 · "+f.label.split(" · ")[0]:n;
 return '<section class="'+(item?"item-fields":"scalar-field")+'"><h3>'+esc(title)+'</h3><div>'+group.map(fieldCard).join("")+'</div></section>';
}
function parse(){const scroll=document.querySelector(".directory")?.scrollTop||0;const rows=fieldGroups(),d=s.docs[focusDoc];if(!panels[0]&&d)panels=[viewAt(focusDoc,focusKey)];
 $("desk").innerHTML=directory()+viewer(panels[0],0)+'<section class="panel spaced"><div class="heading"><h2>解析要素</h2>'+btn("导出台账","export","fields")+'</div>'+'<p class="field-help">输入框里的值用于审核。标为待核实会清空该值，保存后重新校验。</p>'+btn("重复单据校验","duplicates")+(returnTo?btn("返回该规则","return"):"")+'<div class="strip">'+search()+sel("fieldKind",["全部",...kinds.slice(0,-1)],fieldKind)+sel("fieldFilter",["全部字段","非空字段","待确认","人工修正"],fieldFilter)+'</div>'+paged(rows).map(fieldGroup).join("")
 +(!rows.length?"<p>无匹配字段。</p>":"")+pager(rows.length)+btn("保存修正并重查","saveFields","",locked())+'</section>';
 const dir=document.querySelector(".directory");dir.scrollTop=scroll;
 const current=dir.querySelector(".doc-row[aria-pressed=true]");
 if(current){const a=current.getBoundingClientRect(),b=dir.getBoundingClientRect();if(a.top<b.top||a.bottom>b.bottom)dir.scrollTop+=a.top-b.top}
}
function filteredRules(withDoc=true){return Object.entries(s.rules).filter(([k,r])=>(!withDoc||!ruleDoc||r.refs.some(([n])=>n===ruleDoc))&&(r.title+k+r.reason).includes(query[2])&&(ruleFilter==="全部结果"||r.status===ruleFilter)&&(ruleKind==="全部"||r.refs.some(([n])=>s.docs[n]?.kind===ruleKind))&&(!updated||s.updated.includes(k)))}
function selectRule(k){activeRule=k;panels=[];for(const [n,f] of s.rules[k]?.refs||[]){if(!panels.some(p=>p.n===n))panels.push(viewAt(n,f));if(panels.length===2)break}}
function documentResults(){
 const byDoc=new Map(Object.keys(s.docs).map(n=>[n,[]]));
 for(const r of Object.values(s.rules)){
  for(const n of new Set(r.refs.map(([name])=>name)))byDoc.get(n)?.push(r);
 }
 const docs=[...byDoc].map(([name,rules])=>{
  const failed=rules.filter(r=>r.status==="未通过").length;
  const pending=rules.filter(r=>r.status==="待补核").length;
  const status=failed?"未通过":pending||!rules.length?"待补核":"通过";
  return {name,status,count:rules.length,failed,pending};
 });
 const visible=docs.filter(d=>docStatus==="全部结果"||d.status===docStatus);
 const counts=["全部结果","通过","未通过","待补核"].map(v=>'<button data-c="docStatus" data-v="'+v+'" aria-pressed="'+(v===docStatus)+'">'+v+' '+(v==="全部结果"?docs.length:docs.filter(d=>d.status===v).length)+' 份</button>').join("");
 return '<div class="status-tabs">'+counts+'</div><p class="field-help">一份单据涉及的规则全部通过时，单据显示通过。有未通过项时优先显示未通过。</p>'+
  paged(visible).map(d=>'<article class="evidence"><strong>'+esc(d.name)+'</strong> · '+d.status+
  '<p>涉及 '+d.count+' 条规则，其中 '+d.failed+' 条未通过，'+d.pending+' 条待补核。</p>'+btn("查看规则与原因","docRules",d.name,!d.count)+'</article>').join("")+
  (visible.length?"":"<p>没有符合条件的单据。</p>")+pager(visible.length);
}
function audit(){const summary=section==="单据汇总",rows=filteredRules();
 const priority={"未通过":0,"待补核":1,"通过":2};
 if(ruleDoc)rows.sort((a,b)=>priority[a[1].status]-priority[b[1].status]);
 const visible=summary?[]:paged(rows);if(!visible.some(([k])=>k===activeRule))activeRule=visible[0]?.[0];if(!panels.length||!visible.some(([k])=>k===activeRule)||!panels[0]?.rule||panels[0].rule!==activeRule){selectRule(activeRule);panels.forEach(p=>p.rule=activeRule)}
 $("desk").className=summary?"audit summary":panels.length>1?"audit dual":"audit";const list=Object.values(s.rules);
 const used=new Set(list.flatMap(r=>r.refs.map(([n,k])=>n+"|"+k)));
 const unused=allFields().filter(({n,k})=>!used.has(n+"|"+k));
 const card=([k,r])=>{const v=opinions[k]||{},current=activeRule===k&&expanded;
 return '<article class="evidence '+(activeRule===k?"active":"")+'"><small>'+esc([...new Set(r.refs.map(([n])=>n))].join("、"))+'</small><div class="ruleline">'+btn(r.title,"rule",k)+'<span class="badge '+(r.status==="通过"?"":r.status==="未通过"?"bad":"warn")+'">'+r.status+'</span></div>'+'<p class="rule-reason">'+esc(r.reason)+'</p>'+(current?r.refs.map(([n,f],i)=>'<div><small>'+esc(n)+' · 当前采用值 '+esc(s.docs[n]?.fields[f]?.value||"待确认")+'</small>'+btn(s.docs[n]?.fields[f]?.label||f,"ref",i)+((s.docs[n]?.fields[f])?btn("回解析","jump",i):"")+'</div>').join("")+'<label>人工结果 <select id="decision" '+(locked()?'disabled':'')+'>'+opts(["待确认","认可系统结果","有异议"],v.decision||"待确认")+'</select></label><textarea id="reason" placeholder="逐规则处理意见" '+(locked()?'readonly':'')+'>'+esc(v.note)+'</textarea><label><input type="checkbox" id="reject" '+(v.reject?'checked':'')+' '+(locked()?'disabled':'')+'> 此规则要求补核</label>':"")+'</article>'};
 const groups=new Map();
 for(const entry of visible){const n=entry[1].refs[0][0];if(!groups.has(n))groups.set(n,[]);groups.get(n).push(entry)}
 const cards=[...groups].map(([n,entries])=>'<details class="rulegroup" open><summary>'+esc(n)+' · 本页 '+entries.length+' 条</summary>'+entries.map(card).join("")+'</details>').join("");
 const statuses=["全部结果","通过","未通过","待补核"];
 const counts=statuses.map(v=>'<button data-c="status" data-v="'+v+'" aria-pressed="'+(v===ruleFilter)+'">'+v+' '+(v==="全部结果"?list.length:list.filter(r=>r.status===v).length)+' 条</button>').join("");
 const documents=[...new Set(filteredRules(false).flatMap(([,r])=>r.refs.map(([n])=>n)))];
 const body=summary?documentResults():section==="规则结果"?'<div class="status-tabs" aria-label="按规则结果筛选">'+counts+'</div><div class="strip">'+search()+sel("ruleDoc",["全部单据",...new Set([...documents,...(ruleDoc?[ruleDoc]:[])])],ruleDoc||"全部单据")+sel("ruleKind",["全部",...kinds.slice(0,-1)],ruleKind)+'</div><label><input type="checkbox" id="updated" '+(updated?'checked':'')+'>仅看本次重查更新</label>'+btn(expanded?"收起规则结果":"展开规则结果","expand")+cards+(!rows.length?"<p>没有符合条件的规则。</p>":"")+pager(rows.length)+'<details id="unused"><summary>未参与校验的要素（'+unused.length+'）</summary><ul></ul></details>':'<label>业务信息录入<textarea id="info" '+(locked()?'readonly':'')+' placeholder="例如收货说明、经办人、待补件">'+esc(info)+'</textarea></label>';
 $("desk").innerHTML=(summary?"":panels.length?panels.map(viewer).join(""):viewer(null,0))+'<section class="panel audit-pane"><div class="heading"><h2>双重审核</h2>'+btn("导出规则台账","export","rules")+'</div>'+'<div class="strip">'+btn("规则结果","section","规则结果")+btn("单据汇总","section","单据汇总")+btn("信息录入","section","信息录入")+'</div>'+'<div class="audit-scroll">'+body+'</div><div class="audit-submit"><label>整笔交易处理备注<textarea id="note" '+(locked()?'readonly':'')+'>'+esc(note)+'</textarea></label><div class="actions">'+btn("保存草稿","draft","",locked())+btn("通过并完成","finish","通过",locked()||!list.length)+btn("退回并完成","finish","退回",locked()||!list.length)+'</div></div></section>'}
document.addEventListener("toggle",e=>{
 const details=e.target;
 if(details.id!=="unused"||!details.open||details.querySelector("li"))return;
 const used=new Set(Object.values(s.rules).flatMap(r=>r.refs.map(([n,k])=>n+"|"+k)));
 details.querySelector("ul").innerHTML=allFields().filter(x=>!used.has(x.n+"|"+x.k)).map(x=>"<li>"+esc(x.n+" · "+x.f.label)+"</li>").join("");
},true);
function historicalFields(old){
 return '<details><summary>当时的页面分组与全部字段</summary>'+
 old.pages.map(p=>'<small>'+esc(p.file+' · 原始第 '+p.page+' 页 → '+old.layout[p.id].kind+' '+old.layout[p.id].group)+'</small><br>').join("")+
 Object.entries(old.docs).map(([n,d])=>'<h3>'+esc(n)+'</h3>'+Object.values(d.fields).map(f=>'<p>'+esc(f.label+'　｜　提取 '+(f.base||"待确认")+'　｜　采用 '+(f.value||"待确认"))+'</p>').join("")).join("")+'</details>'
}
function exportRows(type){
 const rows=type==="fields"?[["单据","字段","提取值","采用值","原文依据"],...allFields().map(({n,f})=>[n,f.label,f.base,f.value,f.evidence.map(e=>s.pages.find(p=>p.id===e.pid)?.file+" 第"+e.page+"页 "+e.raw).join(" / ")])]:
 [["规则","系统结果","原因","涉及字段","人工结果","规则备注","补核请求","交易状态"],...Object.entries(s.rules).map(([k,r])=>[r.title,r.status,r.reason,r.refs.map(([n,f])=>n+"/"+(s.docs[n]?.fields[f]?.label||f)).join(" / "),s.opinions[k]?.decision||"",s.opinions[k]?.note||"",s.opinions[k]?.reject?"要求补核":"",s.status])];
 const csv=rows.map(row=>row.map(v=>{let x=String(v??"");if(/^[=+@\-\t\r]/.test(x))x="'"+x;return '"'+x.replaceAll('"','""')+'"'}).join(",")).join("\r\n");
 const link=document.createElement("a");link.href=URL.createObjectURL(new Blob(["\ufeff",csv],{type:"text/csv;charset=utf-8"}));link.download="交易"+cid+"-版本"+s.rev+"-"+(type==="fields"?"解析":"规则")+".csv";link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000)}
function evidence(id,num=0){drawing=null;const [n,k]=id.split("|");focusDoc=n;focusKey=k;panels=[viewAt(n,k,num)];replaceViewer(0);for(const row of document.querySelectorAll("[data-field]"))row.classList.toggle("active",row.dataset.field===id)}
function toParse(n,k){parseDoc=n;focusDoc=n;focusKey=k;fieldFilter="全部字段";fieldKind="全部";query[1]="";pg[1]=1+Math.floor(fieldGroups().findIndex(g=>g.some(x=>x.n===n&&x.k===k))/size[1]);panels=[viewAt(n,k)];tab=1;render()}
function turn(to){if(to===tab)return;if(!confirmLeave())return;layout=clone(s.layout);edits={};regions={};drawing=null;opinions=clone(s.opinions);info=s.info;note=s.note;dirty=false;$("dirty").textContent="";tab=to;returnTo=null;parseDoc="";panels=[];render()}
function redrawFilter(){pg[tab]=1;panels=tab===2?[]:panels;render()}
document.addEventListener("input",e=>{const a=e.target;
 if(a.dataset.edit){
  const id=a.dataset.edit,[n,k]=id.split("|"),row=a.closest(".evidence");
  edits[id]=a.value;mark();
  row.querySelector(".original").hidden=a.value===s.docs[n].fields[k].base;
  row.querySelector('[data-c="erase"]').disabled=!a.value||locked();
  const summary=document.querySelector(".viewer .adopted");
  if(summary)summary.textContent="本次审核值："+(a.value||"待核实");
 }
 if(a.id==="reason"||a.id==="decision"){const v=opinions[activeRule]||={note:"",decision:""};if(a.id==="reason")v.note=a.value;else v.decision=a.value==="待确认"?"":a.value;mark()}
 if(a.id==="note"){note=a.value;mark()}if(a.id==="info"){info=a.value;mark()}
 if(a.id==="groupNum")groupNum=+a.value;
 if(a.id==="search"){query[tab]=a.value;redrawFilter();$("search").focus();$("search").setSelectionRange(query[tab].length,query[tab].length)}
});
document.addEventListener("focusin",e=>{if(e.target.dataset.edit)evidence(e.target.dataset.edit)});
document.addEventListener("change",e=>{const a=e.target;
 if(a.id==="uploadOrder"){uploadOrder=a.checked;pg[0]=1;render();return}
 if(a.id==="reject"){const v=opinions[activeRule]||={note:"",decision:""};v.reject=a.checked;mark();return}
 if(a.dataset.kind){layout[a.dataset.kind].kind=a.value;mark();render();return}
 if(a.dataset.group){const n=+a.value;if(!Number.isInteger(n)||n<1||n>999){a.value=layout[a.dataset.group].group;msg("组号应为 1–999 的整数。");return}layout[a.dataset.group].group=n;mark();render();return}
 if(a.dataset.pick){if(a.checked)selected.add(a.dataset.pick);else selected.delete(a.dataset.pick);render();return}
 switch(a.id){case "kindFilter":kindFilter=a.value;break;case "groupKind":groupKind=a.value;return;case "fieldFilter":fieldFilter=a.value;break;case "fieldKind":parseDoc="";fieldKind=a.value;break;case "ruleDoc":ruleDoc=a.value==="全部单据"?"":a.value;break;case "ruleKind":ruleDoc="";ruleKind=a.value;break;case "updated":updated=a.checked;break;case "per":size[tab]=+a.value;break;default:return}redrawFilter()});
document.addEventListener("click",e=>{const b=e.target.closest("[data-c]");if(!b)return;
 const cmd=b.dataset.c,v=b.dataset.v;
 if(cmd==="demo"){
 if(!confirmLeave())return;$("modal").close();run(async()=>{
 const names={"1":["采购合同","供应商发票","入库单"],"2":["采购合同","供应商发票","出库单","货权转移证明"],"3":["采购合同","供应商发票","入库单-01","入库单-02"]}[v];
 const files=[];
 for(const [i,n] of names.entries()){
  const r=await fetch("/purchase-example/"+v+"/"+(i+1));if(!r.ok)throw Error("样本读取失败");
  files.push(new File([await r.blob()],n+".pdf",{type:"application/pdf"}))
 }
 const created=await api("",json({name:"禾页设计 · "+({"1":"办公耗材采购","2":"到货交接","3":"分批到货"}[v])}));
 resetView();await list();await load(created.id);
 await importFiles(files)
 });return}
 if(cmd==="status"){ruleFilter=v;ruleDoc="";ruleKind="全部";query[2]="";updated=false;expanded=true;redrawFilter();return}
 if(cmd==="tab"){turn(+v);return}
 if(cmd==="upload"){if(confirmLeave())$("files").click();return}
 if(cmd==="preview"){const p=s.pages.find(x=>x.id===v),r=layout[v].rotation,w=p.width,h=p.height;
 const t={0:"",90:"translate("+h+" 0) rotate(90)",180:"translate("+w+" "+h+") rotate(180)",270:"translate(0 "+w+") rotate(270)"}[r];
 modal(p.file+" · 原始第 "+p.page+" 页",'<svg style="width:100%" viewBox="0 0 '+(r%180?h:w)+' '+(r%180?w:h)+'"><image transform="'+t+'" href="'+url(v)+'" width="'+w+'" height="'+h+'"/></svg>');return}
 if(cmd==="pickall"){for(const p of s.pages)if(kindFilter==="全部"||layout[p.id].kind===kindFilter)selected.add(p.id)}
 else if(cmd==="clear")selected.clear();
 else if(cmd==="assign"||cmd==="rotate"){if(cmd==="assign"&&(!Number.isInteger(groupNum)||groupNum<1||groupNum>999)){msg("组号应为 1–999 的整数。");return}for(const id of selected){if(cmd==="rotate")layout[id].rotation=(layout[id].rotation+90)%360;else Object.assign(layout[id],{kind:groupKind,group:groupNum})}mark()}
 else if(cmd==="saveLayout"){run(()=>commit("layout",{layout},()=>{tab=1}));return}
 else if(cmd==="rerun"){if(confirmLeave())run(()=>commit("rerun"));return}
 else if(cmd==="grow")tile=Math.min(360,tile+35);else if(cmd==="shrink")tile=Math.max(100,tile-35);else if(cmd==="reset"){tile=165;kindFilter="全部";pg[0]=1}
 else if(cmd==="p")pg[tab]+=+v;else if(cmd==="goto")pg[tab]=Math.floor(+$("goto").value)||1;
 else if(cmd==="allDocs"){parseDoc="";pg[1]=1;render();return}
 else if(cmd==="doc"){toParse(v,Object.keys(s.docs[v].fields)[0]);return}
 else if(cmd==="evidence"||cmd==="candidate"){const bits=v.split("|");evidence(bits.slice(0,2).join("|"),+(bits[2]||0));return}
 else if(["prev","next","plus","minus","fit","full"].includes(cmd)){
 const i=+v,p=panels[i],pages=s.docs[p.n].pages;
 if(cmd==="full"){const a=document.querySelector('[data-panel="'+i+'"]');if(document.fullscreenElement)document.exitFullscreen();else a.requestFullscreen().catch(err=>msg(err.message));return}
 if(cmd==="next"||cmd==="prev")p.pid=pages[pages.indexOf(p.pid)+(cmd==="next"?1:-1)];else p.zoom=cmd==="fit"?100:Math.max(50,Math.min(250,p.zoom+(cmd==="plus"?25:-25)));replaceViewer(i);return}
 else if(cmd==="erase"){edits[v]="";mark();evidence(v);render();msg("字段已标为待核实，保存修正后重新校验。");return}
 else if(cmd==="draw"){const previous=panels[0];evidence(v);if(previous?.n===panels[0]?.n){panels[0].pid=previous.pid;panels[0].zoom=previous.zoom;replaceViewer(0)}drawing=v;msg("在原件上按住鼠标拖出证据框，随后填写采用值并保存。");return}
 else if(cmd==="saveFields"){const changes=Object.entries(edits).map(([id,value])=>{const [doc,key]=id.split("|");return {doc,key,value,...(regions[id]?{manual:regions[id]}:{})}});if(!changes.length){msg("当前没有字段修改。");return}run(()=>commit("fields",{changes},()=>{tab=2;section="规则结果";returnTo=null}));return}
 else if(cmd==="duplicates"){turn(2);if(tab!==2)return;section="规则结果";ruleDoc="";query[2]="重复发票";ruleFilter="全部结果";ruleKind="全部";updated=false;redrawFilter();return}
 else if(cmd==="rule"){selectRule(v);panels.forEach(p=>p.rule=v);expanded=true}
 else if(cmd==="ref"||cmd==="jump"){const [n,k]=s.rules[activeRule].refs[+v];if(cmd==="jump"){
 if(dirty){msg("请先保存审核草稿，再回解析核对。");return}
 returnTo={rule:activeRule,panels:clone(panels)};toParse(n,k);return}
 let i=panels.findIndex(x=>x.n===n);if(i<0)i=panels.length>1?1:0;panels[i]=viewAt(n,k);panels[i].rule=activeRule;replaceViewer(i);return}
 else if(cmd==="return"){if(dirty){msg("请先保存字段修正。");return}tab=2;activeRule=returnTo.rule;panels=returnTo.panels;returnTo=null}
 else if(cmd==="expand")expanded=!expanded;else if(cmd==="section"){section=v;pg[2]=1}
 else if(cmd==="docStatus"){docStatus=v;pg[2]=1}
 else if(cmd==="docRules"){section="规则结果";ruleFilter="全部结果";ruleKind="全部";ruleDoc=v;query[2]="";updated=false;expanded=true;redrawFilter();return}
 else if(cmd==="draft"||cmd==="finish"){run(()=>commit(cmd,{opinions,info,note,status:v}));return}
 else if(cmd==="export"){exportRows(v);msg("已导出第 "+s.rev+" 版已保存数据。");return}
 else if(cmd==="snapshot"){run(async()=>{const old=await api("/"+cid+"/version/"+v);modal("版本 "+v+" · "+old.status,'<p>'+esc(old.info)+'　'+esc(old.note)+'</p>'+historicalFields(old)+Object.entries(old.rules).map(([k,r])=>'<details><summary>'+esc(r.title+" · "+r.status)+'</summary><p>'+esc(r.reason)+'</p><p>'+esc(old.opinions[k]?.decision||"待确认")+(old.opinions[k]?.reject?" · 要求补核":"")+"　"+esc(old.opinions[k]?.note)+'</p>'+r.refs.map(([n,f])=>'<small>'+esc(n+" · "+(old.docs[n]?.fields[f]?.label||f)+" · "+(old.docs[n]?.fields[f]?.value||"待确认"))+'</small><br>').join("")+'</details>').join(""))});return}
 render()
});
run(async()=>{const rows=await list();if(rows.length){const id=Number(location.hash.slice(1));await load(rows.find(x=>x.id===id)?.id||rows[0].id)}});


document.addEventListener("pointerdown",e=>{
 const svg=e.target.closest('[data-panel="0"] svg');
 if(!svg||!drawing||tab!==1||locked()||e.button!==0)return;
 const id=drawing,p=panels[0],page=s.pages.find(x=>x.id===p.pid),g=svg.querySelector("g");
 const inverse=g.getScreenCTM().inverse();
 const point=ev=>{const pt=new DOMPoint(ev.clientX,ev.clientY).matrixTransform(inverse);
 return [Math.min(page.width,Math.max(0,pt.x)),Math.min(page.height,Math.max(0,pt.y))]};
 const start=point(e),rect=document.createElementNS("http://www.w3.org/2000/svg","rect");
 rect.setAttribute("fill","#d68d1240");rect.setAttribute("stroke","#93620d");g.append(rect);
 e.preventDefault();svg.setPointerCapture(e.pointerId);
 function bounds(ev){const end=point(ev);return [Math.min(start[0],end[0]),Math.min(start[1],end[1]),Math.max(start[0],end[0]),Math.max(start[1],end[1])]}
 function move(ev){const [x,y,r,b]=bounds(ev);for(const [k,v] of Object.entries({x,y,width:r-x,height:b-y}))rect.setAttribute(k,v)}
 function stop(){svg.onpointermove=svg.onpointerup=svg.onpointercancel=null;rect.remove();drawing=null}
 svg.onpointermove=move;svg.onpointercancel=stop;svg.onpointerup=ev=>{const box=bounds(ev);stop();
 if(box[2]-box[0]<2||box[3]-box[1]<2){msg("框选范围过小，请重新框选。");return}
 const [n,k]=id.split("|");regions[id]={pid:p.pid,page:page.page,box,raw:"人工框选区域"};
 edits[id]??=s.docs[n].fields[k].value;mark();evidence(id);msg("证据框已选定，保存字段后留痕。")}
});

