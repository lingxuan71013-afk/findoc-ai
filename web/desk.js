const $ = id => document.getElementById(id);
function node(tag, text="", cls="") {
  const item=document.createElement(tag);
  item.textContent=text;
  if(cls) item.className=cls;
  return item;
}
function button(text, action, cls="") {
  const item=node("button",text,cls);
  item.onclick=action;
  return item;
}
function option(value,text){return new Option(text,value)}
function displayValue(key,value){
  if(!value || !["net","tax","total"].includes(key)) return value;
  const [whole,fraction=""]=value.split(".");
  return whole+"."+fraction.padEnd(2,"0");
}
function tell(text){$("message").textContent=text}
async function api(url,options){
  const response=await fetch(url,options);
  let body;
  try{body=await response.json()}catch{throw Error("服务未返回档案数据，请检查本地应用后重试。")}
  if(!response.ok) throw Error(body.error || "请求失败");
  return body;
}
let doc,labels,peerDoc,peerId,loading=false,peerRequest=0;
let view=location.hash.split("/")[1]||"classify";
if(!["classify","parse","audit"].includes(view))view="classify";
let rule="amount", field="total",origin=null;
let bodyPages, picked, drafts, opinions, notes, finalNote;
let positions={};
function position(page=1,key=null){return {page,key,zoom:100,top:0,left:0}}
function fieldPosition(d,key){return {...position(d.fields[key]?.page||d.invoice_pages[0],key),reveal:true}}
function equal(a,b){return JSON.stringify(a)===JSON.stringify(b)}
function last(){return doc.events[0]||{}}
function changes(){
  if(!doc)return [];
  const edits=[];
  if(!equal([...bodyPages].sort((a,b)=>a-b),doc.invoice_pages))edits.push("分类调整");
  if(!equal(drafts,doc.vals)) edits.push("字段");
  if(finalNote!==(last().action===doc.state?last().note:"") ||
    Object.keys(doc.rules).some(k=>(opinions[k]||"")!==(last().decisions?.[k]||"") ||
    (notes[k]||"")!==(last().rule_notes?.[k]||""))) edits.push("审核意见");
  return edits;
}
function dirty(){const edits=changes();$("dirty").textContent=edits.length?"未保存："+edits.join("、"):""}
function mayLeave(){return !changes().length || confirm("当前有未保存的"+changes().join("、")+"。放弃这些输入并切换档案？")}
window.addEventListener("beforeunload",e=>{if(changes().length){e.preventDefault();e.returnValue=""}});
function resetDrafts(){
  drafts={...doc.vals};bodyPages=new Set(doc.invoice_pages);picked=new Set();
  opinions={...last().decisions};notes={...last().rule_notes};
  finalNote=last().action===doc.state?last().note:"";
  $("note").value=finalNote;
}
function setBusy(value){
  loading=value;
  document.querySelector("main").inert=value;
  $("context").inert=value;$("archive").disabled=value;$("upload").disabled=value;
}
async function perform(work){
  if(loading)return;
  setBusy(true);
  try{await work()}catch(e){tell("操作未完成："+e.message)}finally{setBusy(false);dirty()}
}
async function post(action,payload){
  await api("/docs/"+doc.id+"/"+action,{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({...payload,version:doc.version})});
}
async function archives(){
  const data=await api("/docs");labels=data.labels;
  $("archive").replaceChildren(...data.docs.map(d=>option(d.id,"#"+d.id+" · "+d.name+" · "+d.state)));
  $("archive").hidden=!data.docs.length;
  return data.docs;
}
function clearFilters(){
  for(const id of ["field-search","rule-search"])$(id).value="";
  $("group-filter").value=$("field-filter").value="all";$("rule-filter").value="全部";
}
async function openDoc(id){
  const fresh=await api("/docs/"+id);
  doc=fresh;peerDoc=null;peerId=null;peerRequest++;origin=null;clearFilters();resetDrafts();
  rule=Object.keys(doc.rules).find(k=>doc.rules[k].status!=="通过")||"amount";
  field="total";positions={parse:fieldPosition(doc,field),audit:fieldPosition(doc,defaultKey()),peer:position()};
  $("archive").value=id;$("empty").hidden=true;$("context").hidden=false;
  render();tell("档案 #"+id+" 已载入，保留 "+doc.events.length+" 条处理记录。");
}
function defaultKey(){return rule==="amount"?"total":rule==="duplicate"?"number":doc.rules.missing.keys[0]}
function info(){
  $("case").textContent="档案 #"+doc.id+"　/　发票 1";
  $("title").textContent=doc.name;
  $("state").textContent=doc.state;
  $("state").className=doc.state==="退回"?"bad":doc.state==="待复核"?"warn":"";
  history.replaceState(null,"","#"+doc.id+"/"+view);
  for(const b of document.querySelectorAll("[data-view]"))b.setAttribute("aria-current",view===b.dataset.view?"page":"false");
}
function render(){
  info();dirty();
  const classifying=view==="classify", parsing=view==="parse";
  $("classification").hidden=!classifying;$("workspace").hidden=classifying;
  $("directory").hidden=$("parsing").hidden=!parsing;$("auditing").hidden=view!=="audit";
  const compare=view==="audit" && rule==="duplicate" && doc.matches.length>0;
  $("peer").hidden=!compare;$("workspace").className=parsing?"parse":compare?"compare":"audit";
  if(classifying){renderTiles();return}
  viewer("original",doc,positions[view]);
  if(parsing){renderTree();renderFields();$("back").hidden=!origin}
  else{renderRules();if(compare)renderPeer()}
}
function navigate(next){
  if(next==="audit" && origin){returnRule();return}
  view=next;render();
}
for(const b of document.querySelectorAll("[data-view]"))b.onclick=()=>navigate(b.dataset.view);
$("archive").onchange=()=>{
  const id=$("archive").value;
  $("archive").value=doc.id;
  if(mayLeave())perform(()=>openDoc(id));
};
$("upload").onchange=e=>{
  const file=e.target.files[0];e.target.value="";
  if(!file||!mayLeave())return;
  perform(async()=>{
    tell("正在读取 "+file.name+"，提取文字和原始页码…");
    const r=await api("/docs",{method:"POST",headers:{"Content-Type":"application/pdf","X-Filename":encodeURIComponent(file.name)},body:file});
    await archives();view="classify";await openDoc(r.id);
  });
};
function dialog(title,content){
  $("dialog-title").textContent=title;$("dialog-body").replaceChildren(content);
  $("dialog").showModal();
}
$("close-dialog").onclick=()=>$("dialog").close();
function filteredPages(){
  return doc.pages.map((_,i)=>i+1).filter(n=>$("group-filter").value==="all" ||
    bodyPages.has(n)===($("group-filter").value==="body"));
}
function pageUrl(d,n){return "/docs/"+d.id+"/page/"+n}
function renderTiles(){
  const pages=filteredPages(), tiles=$("tiles");tiles.replaceChildren();
  for(const n of pages){
    const card=node("article","","tile"+(picked.has(n)?" active":""));
    const preview=button("",()=>{const img=node("img");img.src=pageUrl(doc,n);img.alt="原始第 "+n+" 页";dialog(doc.name+" · "+img.alt,img)});
    preview.title="放大原始第 "+n+" 页";const img=node("img");img.loading="lazy";img.alt=preview.title;img.src=pageUrl(doc,n);preview.append(img);
    const label=node("label"),check=node("input");check.type="checkbox";check.value=n;check.checked=picked.has(n);
    check.onchange=()=>{if(check.checked)picked.add(n);else picked.delete(n);renderTiles()};
    label.append(check," 原始第 "+n+" 页");card.append(preview,label,node("small",doc.name),node("span",bodyPages.has(n)?"发票 1 · 正文":"附件","badge"));tiles.append(card);
  }
  if(!pages.length)tiles.append(node("p","当前归属下没有页面。"));
  $("selection").textContent="已选 "+picked.size+" 页";$("scope").textContent="调整后 "+bodyPages.size+" / "+doc.pages.length+" 页进入发票 1 的解析。";
  $("save-pages").disabled=!bodyPages.size;
  $("to-body").disabled=$("to-attachment").disabled=!picked.size;dirty();
}
$("group-filter").onchange=renderTiles;
$("select-all").onclick=()=>{filteredPages().forEach(p=>picked.add(p));renderTiles()};
$("clear-selection").onclick=()=>{picked.clear();renderTiles()};
function assignPages(body){for(const n of picked){if(body)bodyPages.add(n);else bodyPages.delete(n)}renderTiles()}
$("to-body").onclick=()=>assignPages(true);$("to-attachment").onclick=()=>assignPages(false);
$("reset-pages").onclick=()=>{bodyPages=new Set(doc.invoice_pages);picked.clear();renderTiles()};
function noOtherEdits(allowed){
  const other=changes().filter(v=>v!==allowed);
  if(!other.length)return true;
  tell("另有未保存的"+other.join("、")+"。请先保存或撤销，再提交本环节。");return false;
}
function allowRecheck(category){
  const other=changes().filter(k=>k!==category);
  return !other.length || confirm("重查将刷新审核依据。放弃另有的未保存输入（"+other.join("、")+"）并继续？");
}
async function reload(){
  doc=await api("/docs/"+doc.id);peerDoc=null;peerRequest++;
  resetDrafts();await archives();$("archive").value=doc.id;
}
$("save-pages").onclick=()=>perform(async()=>{
  if(changes().includes("分类调整")){
    if(!allowRecheck("分类调整"))return;
    await post("classify",{invoice_pages:[...bodyPages]});await reload();tell(last().note);
  }else tell("正文范围已确认，沿用当前解析结果。");
  view="parse";positions.parse=fieldPosition(doc,field);render();
});
function renderTree(){
  const tree=$("tree");tree.replaceChildren(node("small",doc.name));
  for(const group of [true,false]){
    tree.append(node("h3",group?"发票 1":"附件"));
    const pages=doc.pages.map((_,i)=>i+1).filter(n=>doc.invoice_pages.includes(n)===group);
    if(!pages.length)tree.append(node("small","无页面"));
    for(const n of pages)tree.append(button("原始第 "+n+" 页",()=>{positions.parse=position(n);render()},"tree-page"+(n===positions.parse.page?" active":"")));
  }
}
function locate(k){
  field=k;
  const previous=positions.parse;
  positions.parse={...fieldPosition(doc,k),zoom:previous.zoom};
  if(!doc.fields[k].page)positions.parse.page=previous.page;
  viewer("original",doc,positions.parse);renderTree();
  for(const row of $("fields").querySelectorAll(".field")){
    row.classList.toggle("active",row.dataset.key===k);
  }
}
function viewer(id,d,pos){
  const root=$(id),oldImage=root.querySelector(".sheet img");
  const url=pageUrl(d,pos.page);
  const img=oldImage?.getAttribute("src")===url ? oldImage : node("img");
  root.replaceChildren();
  const heading=node("div","","heading"),link=node("a","打开 PDF ↗");link.href="/docs/"+d.id+"/pdf";link.target="_blank";link.rel="noopener";
  heading.append(node("h2",id==="peer"?"关联档案 #"+d.id:"原件 · 档案 #"+d.id),link);
  root.append(heading,node("small",d.name+"　/　票号 "+(d.vals.number||"待确认")));
  const pager=node("div","","pager");
  function move(delta){pos.page+=delta;pos.top=pos.left=0;refresh()}
  function refresh(){viewer(id,d,pos);if(view==="parse")renderTree()}
  const prev=button("‹",()=>move(-1)),next=button("›",()=>move(1));
  prev.title="上一页";next.title="下一页";prev.disabled=pos.page<=1;next.disabled=pos.page>=d.pages.length;
  pager.append(prev,node("span","原始第 "+pos.page+" / "+d.pages.length+" 页"),next);
  for(const [text,scale] of [["−",pos.zoom-25],["＋",pos.zoom+25],["适宽",100]]){
    const b=button(text,()=>{pos.zoom=scale;refresh()});b.disabled=scale<50||scale>250;pager.append(b);
  }
  const viewport=node("div","","viewport"),sheet=node("div","","sheet");
  sheet.style.width=pos.zoom+"%";img.alt="原始第 "+pos.page+" 页";
  if(img!==oldImage)img.src=url;
  sheet.append(img);
  const f=d.fields[pos.key],mark=node("div","","mark");
  if(f && f.page===pos.page && f.box){
    const [w,h]=d.pages[pos.page-1],[x,y,r,b]=f.box;
    Object.assign(mark.style,{left:100*x/w+"%",top:100*y/h+"%",width:100*(r-x)/w+"%",height:100*(b-y)/h+"%"});
    sheet.append(mark);
  }
  viewport.append(sheet);
  let restored=false;
  function restore(){
    if(!viewport.isConnected)return;
    viewport.scrollTop=pos.top;viewport.scrollLeft=pos.left;
    if(pos.reveal && mark.isConnected){
      viewport.scrollTop=Math.max(0,mark.offsetTop-(viewport.clientHeight-mark.offsetHeight)/2);
      viewport.scrollLeft=Math.max(0,mark.offsetLeft-Math.max(12,(viewport.clientWidth-mark.offsetWidth)/2));
      delete pos.reveal;
    }
    restored=true;
  }
  img.onload=restore;
  viewport.onscroll=()=>{if(restored){pos.top=viewport.scrollTop;pos.left=viewport.scrollLeft}};
  root.append(pager,viewport);
  if(f){
    root.append(node("p",labels[pos.key]+" · "+(f.page?"原始第 "+f.page+" 页 · ":"")+(f.raw||"未找到可定位原文"),"source"));
    if(view==="audit")root.append(node("small","首次提取 "+(d.initial_fields[pos.key].value||"待确认")+"　/　当前采用值 "+(d.vals[pos.key]||"待确认")+(d.vals[pos.key]!==f.value?"（人工修正）":"")));
  }
  if(img.complete && img.naturalWidth)restore();
}
function renderFields(){
  const wrap=$("fields");wrap.replaceChildren();let total=0;
  for(const [title,keys] of [["单据信息",["supplier","number","date","currency"]],["金额信息",["net","tax","total"]]]){
    const matched=keys.filter(k=>labels[k].includes($("field-search").value.trim()) &&
      ($("field-filter").value!=="missing"||!drafts[k]) &&
      ($("field-filter").value!=="edited"||drafts[k]!==doc.fields[k].value));
    if(!matched.length)continue;
    wrap.append(node("h3",title));total+=matched.length;
    for(const k of matched){
      const f=doc.fields[k],row=node("div","","field"+(field===k?" active":""));
      row.dataset.key=k;
      const label=node("button",labels[k]+" ↗");
      row.addEventListener("focusin",()=>locate(k));
      row.onclick=()=>locate(k);
      const input=node("input");input.type="text";input.id="value-"+k;input.value=drafts[k]===doc.vals[k]?displayValue(k,drafts[k]):drafts[k];input.placeholder="待确认";input.maxLength=500;input.setAttribute("aria-label",labels[k]+"当前采用值");
      input.oninput=()=>{drafts[k]=input.value;dirty()};
      const conflict=f.candidates?.length>1;
      row.append(label,node("small",(conflict?"原文冲突 · ":"")+(f.page?"原始第 "+f.page+" 页 · ":"")+(f.raw||"未找到可定位原文")),
        node("small","首次提取 "+(doc.initial_fields[k].value||"待确认")+"　/　来源 "+f.source+(drafts[k]!==f.value?" → 人工修正":"")),
        node("small","当前采用值"),input);
      wrap.append(row);
    }
  }
  if(!total)wrap.append(node("p","没有符合条件的字段。"));
}
$("field-search").oninput=$("field-filter").onchange=renderFields;
function jump(k){
  origin={rule,pos:{...positions.audit},peer:{...positions.peer},peerId,scroll:$("checks").scrollTop};
  view="parse";$("field-search").value="";$("field-filter").value="all";render();locate(k);
  $("value-"+k)?.closest(".field")?.scrollIntoView({block:"nearest"});
}
function returnRule(){
  if(origin){
    rule=origin.rule;positions.audit=origin.pos;positions.peer=origin.peer;peerId=origin.peerId;
    if(!visibleRules().some(([k])=>k===rule)){$("rule-filter").value="全部";$("rule-search").value=""}
  }
  view="audit";render();if(origin)$("checks").scrollTop=origin.scroll;origin=null;
}
$("back").onclick=returnRule;
$("save-fields").onclick=()=>perform(async()=>{
  if(changes().includes("字段")){
    if(!allowRecheck("字段"))return;
    await post("fields",{values:drafts});await reload();
    tell("字段已保存。已重查金额合计、重复发票、关键字段缺失。");
  }else tell("当前显示已保存字段的三条规则结果。");
  returnRule();
});
function badge(text){return node("span",text,"badge "+(text==="未通过"?"bad":text==="待补核"?"warn":""))}
function visibleRules(){
  return Object.entries(doc.rules).filter(([,r])=>r.title.includes($("rule-search").value.trim()) &&
    ($("rule-filter").value==="全部" || r.status===$("rule-filter").value));
}
function selectRule(k){
  rule=k;origin=null;positions.audit=fieldPosition(doc,defaultKey());positions.audit.reveal=true;
  positions.peer=position();render();
}
function filterRules(){
  const visible=visibleRules();
  if(visible.length && !visible.some(([k])=>k===rule))selectRule(visible[0][0]);
  else render();
}
$("rule-search").oninput=$("rule-filter").onchange=filterRules;
function renderRules(){
  const rules=Object.values(doc.rules),visible=visibleRules(),wrap=$("checks");
  $("counts").textContent=["通过","未通过","待补核"].map(s=>s+" "+rules.filter(r=>r.status===s).length).join(" · ");
  $("visible-count").textContent="当前显示 "+visible.length+" / "+rules.length+" 条规则";
  wrap.replaceChildren();
  if(!visible.length)wrap.append(node("p","没有符合搜索和筛选条件的规则。"));
  for(const [k,r] of visible){
    const row=node("article","","rule"+(k===rule?" active":""));row.dataset.rule=k;
    row.append(button(r.title,()=>selectRule(k),"rule-title"),badge(r.status));
    if(rule!==k){row.append(node("small","　人工："+(opinions[k]||"待确认")));wrap.append(row);continue}
    row.append(node("p",r.reason),node("small","档案 #"+doc.id+" · 发票 1 · 参与字段"));
    const links=node("div","","buttons");
    for(const key of r.keys)links.append(button(labels[key]+" ↗",()=>jump(key)));
    row.append(links);
    if(k==="duplicate" && doc.matches.length){
      const sel=node("select");sel.id="peer-select";sel.setAttribute("aria-label","关联档案");
      for(const id of doc.matches)sel.append(option(id,"关联档案 #"+id));
      if(doc.matches.includes(peerId))sel.value=peerId;
      sel.onchange=()=>{positions.peer=position();loadPeer(Number(sel.value))};
      const bar=node("div","","buttons");bar.append(sel);
      for(const key of ["supplier","number"])bar.append(button("对照"+labels[key],()=>{
        positions.audit=fieldPosition(doc,key);positions.peer=peerDoc?fieldPosition(peerDoc,key):position(1,key);render();
      }));
      row.append(bar,node("small","按双方当前采用值查重，原件旁列出首次提取值。"));
    }
    const select=node("select");select.id="decision-"+k;
    for(const v of ["","认可系统结果","有异议"])select.append(option(v,v||"待确认"));
    select.value=opinions[k]||"";select.onchange=()=>{opinions[k]=select.value;dirty()};
    const opinion=node("label","人工意见");opinion.append(select);
    const input=node("textarea");input.id="rule-note-"+k;input.maxLength=4000;input.rows=2;input.value=notes[k]||"";
    input.placeholder="记录这条规则的核对依据";input.oninput=()=>{notes[k]=input.value;dirty()};
    const noteLabel=node("label","规则备注");noteLabel.append(input);row.append(opinion,noteLabel);wrap.append(row);
  }
}
async function loadPeer(id){
  const ticket=++peerRequest;
  peerId=id;
  try{
    $("peer").replaceChildren(node("p","正在读取档案 #"+id+" 的原件…"));
    const data=await api("/docs/"+id);if(ticket!==peerRequest)return;
    peerDoc=data;if(view==="audit" && rule==="duplicate")renderPeer();
  }catch(e){if(ticket===peerRequest)tell("关联原件读取失败："+e.message)}
}
function renderPeer(){
  const id=Number($("peer-select")?.value||doc.matches[0]);
  if(!peerDoc || peerDoc.id!==id){loadPeer(id);return}
  if(!positions.peer.key)positions.peer=fieldPosition(peerDoc,positions.audit.key||"number");
  viewer("peer",peerDoc,positions.peer);
}
$("note").oninput=()=>{finalNote=$("note").value;dirty()};
for(const b of document.querySelectorAll("[data-state]"))b.onclick=()=>perform(async()=>{
  if(!noOtherEdits("审核意见"))return;
  const decisions=Object.fromEntries(Object.entries(opinions).filter(([,v])=>v));
  await post("review",{values:doc.vals,state:b.dataset.state,note:finalNote,decisions,rule_notes:notes});
  await reload();render();tell("已保存逐条规则意见、备注及整票决定。");
});
$("logs").onclick=()=>{
  const list=node("div");
  for(const e of doc.events){
    const item=node("details","","record");
    item.append(node("summary",e.action+" · "+new Date(e.at).toLocaleString("zh-CN")));
    if(e.note)item.append(node("p",e.note));
    item.append(node("p",e.result.alerts.amount||e.result.formula));
    for(const k of ["duplicate","missing"])if(e.result.alerts[k])item.append(node("p",e.result.alerts[k]));
    for(const k of Object.keys(doc.rules)){
      if(e.decisions[k]||e.rule_notes[k])item.append(node("p",doc.rules[k].title+" · "+(e.decisions[k]||"待确认")+"　"+(e.rule_notes[k]||"")));
    }
    item.append(node("small",Object.entries(e.values).map(([k,v])=>labels[k]+" "+(v||"待确认")).join("　/　")));
    list.append(item);
  }
  if(list.firstChild)list.firstChild.open=true;
  dialog("档案 #"+doc.id+" · 处理记录",list);
};
perform(async()=>{
  const rows=await archives();
  if(rows.length){
    const id=Number(location.hash.slice(1).split("/")[0]);
    await openDoc(rows.find(r=>r.id===id)?.id||rows[0].id);
  }
});
