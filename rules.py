"""规则只读取当前字段；相同供应商和票号的其他档案由数据库层传入。"""
from decimal import Decimal
from fields import LABELS, MONEY, AMOUNT


def duplicate_key(values):
    return tuple(values[k].strip().casefold() for k in ("supplier", "number"))


def check(values, matches):
    alerts = {}
    missing = [LABELS[k] for k, v in values.items() if not v.strip()]
    if missing:
        alerts["missing"] = "请补核关键字段：" + "、".join(missing)
    if matches:
        alerts["duplicate"] = f"供应商 {values['supplier']} 的发票号 {values['number']} 同时出现在档案 " + "、".join(map(str, matches))
    absent = [LABELS[k] for k in MONEY if not values[k]]
    formula = "待补核：" + "、".join(absent) + "。暂停差额计算。"
    if all(AMOUNT.fullmatch(values[k]) for k in MONEY):
        net, tax, total = [Decimal(values[k].replace(",", "")) for k in MONEY]
        difference = total - net - tax
        unit = {"CNY": "元", "人民币": "元"}.get(values["currency"].upper(), values["currency"] or "（币种待确认）")
        formula = f"未税金额 {net:,.2f} + 税额 {tax:,.2f} = 应计总额 {net+tax:,.2f}；当前含税总额 {total:,.2f}。"
        if difference:
            alerts["amount"] = f"{formula} 含税总额{'多' if difference > 0 else '少'}计，差额 {abs(difference):,.2f} {unit}。"
        else:
            formula += " 金额一致。"
    return dict(formula=formula, alerts=alerts)


def rule_details(values, matches):
    result = check(values, matches)
    alerts = result["alerts"]
    missing = [k for k in LABELS if not values[k]]
    entries = {}
    for key, title, keys, explanation in [
        ("amount","金额合计核对",list(MONEY),result["formula"]),
        ("duplicate","重复发票",["supplier","number"],"未发现同供应商、同发票号的其他档案。"),
        ("missing","关键字段缺失",missing or list(LABELS),"七项关键字段均已填写。")
    ]:
        status = "未通过" if key in alerts else "通过"
        if key != "missing" and any(k in missing for k in keys):
            status = "待补核"
            if key == "duplicate":
                explanation = "请补核" + "、".join(LABELS[k] for k in keys if k in missing) + "后查重。"
        entries[key] = dict(title=title, status=status, keys=keys, reason=alerts.get(key, explanation))
    return entries
