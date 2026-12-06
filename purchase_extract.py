"""采购材料的页分类、要素及网格明细提取。坐标始终基于上传原页。"""
import re
from datetime import date
from io import BytesIO
import pdfplumber
from fields import LABELS, PATTERNS, MONEY, AMOUNT

KINDS = ("采购合同", "供应商发票", "入库单", "出库单", "货权转移证明", "附件")
NAMES = dict(LABELS, contract="合同编号", buyer="采购方", date_signed="签订日期",
             terms="付款条款", delivery="入库单号", received="收货日期", warehouse="仓库",
             upper="大写金额", signer="签署人", buyer_seal="采购方签章", seller_seal="供方签章",
             outbound="出库单号", shipped="发货日期", transfer="货权证明号", transferred="转移日期",
             item="商品名称", qty="数量", unit="单位", spec="商品规格", issued="签发日期")
TABLE_LABELS = {
    "sku": ("商品编码","物料编码","产品编码"),
    "item": ("商品名称","物料名称","产品名称","名称","品名"),
    "spec": ("商品规格","规格型号","规格","型号"),
    "qty": ("数量","产品数量"), "unit": ("单位","计量单位")
}
SCHEMA = {
    "采购合同": ("contract","supplier","buyer","date_signed","currency","total","upper","terms","signer","buyer_seal","seller_seal"),
    "供应商发票": (*LABELS,"contract","buyer"),
    "入库单": ("delivery","contract","supplier","buyer","received","warehouse","issued"),
    "出库单": ("outbound","contract","supplier","buyer","shipped","warehouse","issued"),
    "货权转移证明": ("transfer","contract","supplier","buyer","transferred","issued"),
    "附件": ()
}
EXTRA = {"supplier":"供方|销方|销售方","total":"合同金额|价税合计","buyer":"买方|需方|购买方",
         "terms":"付款方式|付款结算方式","contract":"采购合同号|合同号"}
PAT = dict(PATTERNS)
for key,label in NAMES.items():
    pattern = re.compile(r"^(?:"+label+"|"+EXTRA.get(key,label)+r")\s*[:：]\s*(.+)$",re.I)
    PAT[key] = [pattern]+([PAT[key]] if key in PAT else [])


def read_pages(data):
    out=[]
    with pdfplumber.open(BytesIO(data)) as pdf:
        if not 1<=len(pdf.pages)<=40:
            raise ValueError("单个文件支持 1–40 页。")
        for n,p in enumerate(pdf.pages,1):
            if max(p.width,p.height)>2500:
                raise ValueError("页面尺寸超出支持范围。")
            lines=p.extract_text_lines(return_chars=True)
            kind="附件"
            for line in lines[:4]:
                title=line["text"].lower()
                if ":" in title or "：" in title:continue
                for category,words in zip(KINDS,[("采购合同","purchase contract"),("供应商发票","发票","invoice"),("入库单","收货单","goods receipt"),("出库单","发货单"),("货权转移证明",)]):
                    if any(w in title for w in words):
                        kind=category
                        break
                if kind!="附件":break
            hits=[]
            def evidence(key,value,raw,box):
                x,y,r,b=box
                if key=="issued":
                    parts=re.fullmatch(r"(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?",value)
                    try:
                        value=date(*map(int,parts.groups())).isoformat() if parts else ""
                    except ValueError:
                        value=""
                hits.append(dict(key=key,value=value,raw=raw,page=n,
                                 box=[x-p.bbox[0],y-p.bbox[1],r-p.bbox[0],b-p.bbox[1]]))
            segments=[]
            for ln in lines:
                # 双栏表头可能被 PDF 合并为一行，只有右栏另起标签时才拆开。
                chars=sorted(ln["chars"],key=lambda c:c["x0"])
                start=0
                for i in range(1,len(chars)):
                    if chars[i]["x0"]-chars[i-1]["x1"]<24:continue
                    right="".join(c["text"] for c in chars[i:])
                    if not any(pat.match(right) for pats in PAT.values() for pat in pats):continue
                    part=chars[start:i]
                    segments.append(dict(text="".join(c["text"] for c in part),x0=part[0]["x0"],x1=part[-1]["x1"],top=ln["top"],bottom=ln["bottom"]))
                    start=i
                if start:
                    part=chars[start:]
                    segments.append(dict(text="".join(c["text"] for c in part),x0=part[0]["x0"],x1=part[-1]["x1"],top=ln["top"],bottom=ln["bottom"]))
                else:segments.append(ln)
            for ln in segments:
                raw=ln["text"].strip()
                for key,patterns in PAT.items():
                    for pattern in patterns:
                        m=pattern.fullmatch(raw)
                        if m:
                            v=m[1].strip()
                            evidence(key,v if key not in MONEY or AMOUNT.fullmatch(v) else "",raw,
                                     [ln["x0"],ln["top"],ln["x1"],ln["bottom"]])
                            break
            for table_no,t in enumerate(p.find_tables(),1):
                rows=t.extract()
                if not rows or not rows[0]:continue
                columns = {key: i for i, cell in enumerate(rows[0])
                           for key, names in TABLE_LABELS.items() if "".join((cell or "").split()) in names}
                if "item" not in columns or len(columns)<2:
                    def field_key(cell):
                        token=(cell or "").strip().rstrip(":：")+"：x"
                        return next((key for key,patterns in PAT.items() if any(p.fullmatch(token) for p in patterns)),None)
                    for i,row in enumerate(rows):
                        for j,cell in enumerate(row):
                            key=field_key(cell)
                            if not key:continue
                            if j+1<len(row) and row[j+1] and not field_key(row[j+1]):
                                ri,cj=i,j+1
                            elif i+1<len(rows) and j<len(rows[i+1]):
                                ri,cj=i+1,j
                            else:continue
                            raw=(rows[ri][cj] or "").strip()
                            box=t.rows[ri].cells[cj]
                            if raw and box and not field_key(raw):
                                evidence(key,raw if key not in MONEY or AMOUNT.fullmatch(raw) else "",raw,box)
                    continue
                for row_no,(cells,vals) in enumerate(zip(t.rows[1:],rows[1:]),1):
                    item=(vals[columns["item"]] or "").strip()
                    sku=(vals[columns["sku"]] or "").strip() if "sku" in columns else ""
                    if not (sku or item) or item in ("合计","总计"):continue
                    prefix="line/"+sku if sku and not any(c in sku for c in "/|") else f"row/{n}/{table_no}/{row_no}"
                    for key,idx in columns.items():
                        if key=="sku":continue
                        if cells.cells[idx] and vals[idx]:
                            v=vals[idx].replace("\n"," ").strip()
                            evidence(prefix+"/"+key,v,v,cells.cells[idx])
            out.append(dict(page=n,width=p.width,height=p.height,kind=kind,hits=hits,text=bool(lines)))
    if not any(p["text"] for p in out):
        raise ValueError("没有可复制文字，请上传文字型 PDF。")
    return out


def summarize(pages,layout,previous):
    docs={}
    for p in pages:
        role=layout[p["id"]]
        kind,group=role["kind"],role["group"]
        if kind=="附件":continue
        doc=docs.setdefault(f"{kind} {group}",dict(kind=kind,pages=[],fields={}))
        doc["pages"].append(p["id"])
        fields=doc["fields"]
        for key in SCHEMA[kind]:fields.setdefault(key,{"evidence":[]})
        for hit in p["hits"]:
            key=hit["key"]
            if key.startswith("row/"):
                key="row/"+p["id"]+"/"+key.split("/",2)[2]
            if key in SCHEMA[kind] or key.startswith(("line/","row/")):
                fields.setdefault(key,{"evidence":[]})["evidence"].append(dict(hit,pid=p["id"]))
    for name,d in docs.items():
        for key,f in d["fields"].items():
            ev=f["evidence"]
            vals={e["value"] for e in ev}
            base=next(iter(vals)) if len(vals)==1 and not (key.startswith("line/") and len(ev)>1) else ""
            old=previous.get(name,{}).get("fields",{}).get(key,{})
            same=old.get("evidence")==ev and (bool(ev) or previous.get(name,{}).get("pages")==d["pages"])
            if old.get("manual"):
                same=same and old["manual"]["pid"] in d["pages"]
                if same:f["manual"]=old["manual"]
            label=NAMES.get(key,key)
            if key.startswith("line/"):
                label=key.split("/")[1]+" · "+NAMES.get(key.rsplit("/",1)[1],"")
            elif key.startswith("row/"):
                label="第 "+key.split("/")[-2]+" 行 · "+NAMES[key.rsplit("/",1)[1]]
            f.update(base=base,value=old["value"] if same else base,label=label)
    return docs
