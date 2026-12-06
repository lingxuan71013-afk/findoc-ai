"""以原字段引用连接两份单据。合同编号或商品编码不唯一时转人工补核。"""
from decimal import Decimal, InvalidOperation
import re
from rules import rule_details, duplicate_key
from purchase_extract import SCHEMA


def upper_amount(text):
    """读取常用人民币大写；不支持的写法交给人工。"""
    text=text.removeprefix("人民币").replace("圆","元").replace("正","整")
    match=re.fullmatch(r"([零壹贰叁肆伍陆柒捌玖拾佰仟万亿]+)元(?:整|(?:零?([壹贰叁肆伍陆柒捌玖])角)?(?:零?([壹贰叁肆伍陆柒捌玖])分)?)",text)
    if not match:return None
    digits="零壹贰叁肆伍陆柒捌玖"
    units={"拾":10,"佰":100,"仟":1000,"万":10000,"亿":100000000}
    total=section=digit=0
    last_small,last_large=10000,10**12
    for c in match[1]:
        if c in digits:
            if digit:return None
            digit=digits.index(c)
            continue
        scale=units[c]
        if scale<10000:
            if not digit or scale>=last_small:return None
            section+=digit*scale
            last_small=scale
        else:
            if scale>=last_large or not section+digit:return None
            total+=(section+digit)*scale;section=0
            last_large,last_small=scale,10000
        digit=0
    return Decimal(total+section+digit)+Decimal(digits.index(match[2] or "零"))/10+Decimal(digits.index(match[3] or "零"))/100


def evaluate(docs):
    results={}
    vals={name:{k:f["value"] for k,f in d["fields"].items()} for name,d in docs.items()}
    def add(key,title,status,why,refs):
        results[key]=dict(title=title,status=status,reason=why,refs=refs)
    def compare(a,b,k,title,numeric=False):
        x,y=vals[a].get(k,""),vals[b].get(k,"")
        status="待补核"
        if x and y:
            try:
                same=Decimal(x.replace(",",""))==Decimal(y.replace(",","")) if numeric else x.casefold()==y.casefold()
                status="通过" if same else "未通过"
            except InvalidOperation:pass
        add(f"{a}|{b}|{k}",title,status,f"{a}：{x or '待确认'}；{b}：{y or '待确认'}。",[[a,k],[b,k]])
    invoices=[n for n,d in docs.items() if d["kind"]=="供应商发票"]
    contracts=[n for n,d in docs.items() if d["kind"]=="采购合同"]
    for n,d in docs.items():
        v=vals[n]
        if n in invoices:
            others=[a for a in invoices if a!=n and all(duplicate_key(v)) and duplicate_key(v)==duplicate_key(vals[a])]
            for k,r in rule_details({key:v[key] for key in SCHEMA["供应商发票"][:7]},others).items():
                refs=[[n,f] for f in r["keys"]]
                if k=="duplicate":refs.extend([a,f] for a in others for f in ("supplier","number"))
                add(n+"|"+k,r["title"],r["status"],r["reason"],refs)
        if n in contracts:
            related=[a for a in docs if a!=n and v["contract"] and vals[a].get("contract")==v["contract"]]
            absent=[]
            if not any(a in invoices for a in related):absent.append("供应商发票")
            if not any(docs[a]["kind"] in ("入库单","出库单","货权转移证明") for a in related):
                absent.append("收发货或货权凭证")
            add(n+"|materials","交易材料齐备","待补核" if absent else "通过",
                "同一合同编号下待补："+ "、".join(absent) if absent else "已关联发票及收发货或货权凭证。",
                [[n,"contract"]]+[[a,"contract"] for a in related])
            big=upper_amount(v["upper"])
            status="待补核"
            if big is not None and v["total"] and v["currency"] in ("CNY","人民币"):
                status="通过" if big==Decimal(v["total"].replace(",","")) else "未通过"
            add(n+"|upper","合同大小写金额",status,
                f"大写 {v['upper'] or '待确认'}；小写 {v['total'] or '待确认'} {v['currency']}。",
                [[n,"upper"],[n,"total"],[n,"currency"]])
            continue
        matched=[c for c in contracts if v["contract"] and v["contract"]==vals[c]["contract"]]
        add(n+"|link","关联合同","通过" if len(matched)==1 else "待补核",
            f"合同编号 {v['contract'] or '待确认'}，找到 {len(matched)} 份合同。",
            [[n,"contract"]]+[[c,"contract"] for c in matched])
        if len(matched)!=1:continue
        c=matched[0]
        for k,title in [("supplier","供方名称一致"),("buyer","采购方名称一致")]:compare(c,n,k,title)
        if n in invoices:compare(c,n,"currency","币种一致")
        skus=sorted({k.split("/")[1] for k in [*v,*vals[c]] if k.startswith("line/")})
        uncoded=[[name,key] for name in (c,n) for key in vals[name] if key.startswith("row/") and key.endswith("/item")]
        if uncoded:
            add(n+"|items","商品明细","待补核","部分明细缺少可用于匹配的商品编码，请逐行核对。",uncoded)
        elif not skus:
            add(n+"|items","商品明细","待补核","未识别带商品编码的明细表。",[[c,"contract"],[n,"contract"]])
        for sku in skus:
            for key,title in [("item","商品名称"),("unit","计量单位")]:
                compare(c,n,f"line/{sku}/{key}",sku+" · "+title)
            spec=f"line/{sku}/spec"
            if spec in v or spec in vals[c]:
                compare(c,n,spec,sku+" · 商品规格")
            if d["kind"]=="入库单":
                # 单次到货可以少于订单数量。累计到货需要单独的跨批次规则。
                k=f"line/{sku}/qty"
                x,y=vals[c].get(k,""),v.get(k,"")
                status="待补核"
                if x and y and vals[c].get(f"line/{sku}/unit") and vals[c].get(f"line/{sku}/unit")==v.get(f"line/{sku}/unit"):
                    try:
                        ordered,received=Decimal(x.replace(",","")),Decimal(y.replace(",",""))
                        if ordered.is_finite() and received.is_finite():
                            status="通过" if 0<=received<=ordered else "未通过"
                    except InvalidOperation:pass
                add(n+"|qty|"+sku,sku+" · 本次入库量上限",status,
                    f"合同订购 {x or '待确认'}，本次入库 {y or '待确认'}。按相同单位比较本次到货。",[[c,k],[n,k]])
    for c in contracts:
        number=vals[c]["contract"]
        if not number or sum(vals[n]["contract"]==number for n in contracts)!=1:
            continue
        receipts=[n for n,d in docs.items() if d["kind"]=="入库单" and vals[n]["contract"]==number]
        if len(receipts)<2:continue
        receipt_numbers=[vals[n]["delivery"].strip().casefold() for n in receipts]
        keys=sorted({k.rsplit("/",1)[0]+"/qty" for n in [c,*receipts] for k in vals[n] if k.startswith("line/")})
        for k in keys:
            sku=k.split("/")[1]
            unit_key=f"line/{sku}/unit"
            refs=[[c,k]]
            pieces=[]
            errors=[]
            unit=vals[c].get(unit_key,"")
            if not all(receipt_numbers) or len(set(receipt_numbers))!=len(receipt_numbers):
                errors.append("入库单号缺失或重复，请先确认收货批次")
                refs.extend([n,"delivery"] for n in receipts)
            if not unit:errors.append("合同计量单位待确认")
            total=Decimal(0)
            try:
                limit=Decimal(vals[c].get(k,"").replace(",",""))
                if not limit.is_finite() or limit<0:raise InvalidOperation
            except InvalidOperation:
                errors.append("合同订购数量待确认")
                limit=None
            for n in receipts:
                if not any(f.startswith("line/") for f in vals[n]):
                    errors.append(n+" 缺少可核对明细")
                    refs.append([n,"delivery"])
                    continue
                if k not in vals[n]:
                    # 有该商品名称但没有数量列，不能把它当作零入库。
                    if f"line/{sku}/item" in vals[n]:
                        errors.append(n+" 缺少数量")
                        refs.append([n,f"line/{sku}/item"])
                    continue
                refs.append([n,k])
                try:
                    q=Decimal(vals[n][k].replace(",",""))
                    if not q.is_finite() or q<0 or vals[n].get(unit_key)!=unit:raise InvalidOperation
                except InvalidOperation:
                    errors.append(n+" 数量或单位待核")
                    continue
                pieces.append(f"{n} {q:f}");total+=q
            status="待补核"
            if errors:
                why="；".join(errors)+"。暂缓累计判断。"
            else:
                status="未通过" if total>limit else "通过"
                why=" + ".join(pieces or ["0"])+f" = 累计 {total:f} {unit}，合同订购 {limit:f} {unit}。"
                if total>limit:why+=f"超收 {total-limit:f} {unit}。"
            add(c+"|cumulative|"+sku,sku+" · 分批累计入库",status,why,refs)
    return results
