"""本地档案。每次写入在同一个事务中保存复核和受影响的检查记录。"""
import hashlib
import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from fields import LABELS, MONEY, AMOUNT, extract
from rules import check, duplicate_key, rule_details


def connect(path):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    db.executescript("""
        CREATE TABLE IF NOT EXISTS docs(
          id INTEGER PRIMARY KEY, digest TEXT UNIQUE, name TEXT, pdf BLOB,
          fields TEXT, pages TEXT, vals TEXT, result TEXT, state TEXT, version INTEGER);
        CREATE TABLE IF NOT EXISTS events(
          seq INTEGER PRIMARY KEY, doc INTEGER, at TEXT, action TEXT, note TEXT,
          vals TEXT, result TEXT);
        CREATE TABLE IF NOT EXISTS classification(
          doc INTEGER PRIMARY KEY, invoice_pages TEXT, initial_fields TEXT);
        CREATE TABLE IF NOT EXISTS rule_reviews(
          event INTEGER PRIMARY KEY, decisions TEXT);
        CREATE TABLE IF NOT EXISTS review_notes(event INTEGER PRIMARY KEY, notes TEXT);
    """)
    return db


def dump(value):
    return json.dumps(value, ensure_ascii=False)


def refresh(db, target, action, note):
    docs = db.execute("SELECT id, vals, result FROM docs ORDER BY id").fetchall()
    groups = {}
    for row in docs:
        key = duplicate_key(json.loads(row["vals"]))
        if all(key):
            groups.setdefault(key, []).append(row["id"])
    for row in docs:
        ident = row["id"]
        vals = json.loads(row["vals"])
        matches = [i for i in groups.get(duplicate_key(vals), []) if i != ident]
        checked = check(vals, matches)
        if ident != target and json.loads(row["result"])["alerts"].get("duplicate") == checked["alerts"].get("duplicate"):
            continue
        result = dump(checked)
        db.execute("""UPDATE docs SET result=?,version=version+1,
                   state=CASE WHEN id=? THEN state ELSE '待复核' END WHERE id=?""",
                   (result, target, ident))
        db.execute("INSERT INTO events(doc,at,action,note,vals,result) VALUES(?,?,?,?,?,?)",
                   (ident, datetime.now(timezone.utc).isoformat(timespec="seconds"),
                    action if ident == target else "关联发票变更后重查",
                    note if ident == target else "", row["vals"], result))


def upload(db, data, name):
    digest = hashlib.sha256(data).hexdigest()
    with db:
        db.execute("BEGIN IMMEDIATE")
        old = db.execute("SELECT id FROM docs WHERE digest=?", (digest,)).fetchone()
        if old:
            return old["id"]
        fields, sizes = extract(data)
        vals = {key: field["value"] for key, field in fields.items()}
        cursor = db.execute("INSERT INTO docs VALUES(NULL,?,?,?,?,?,?,?, ?,0)",
                            (digest, name, data, dump(fields), dump(sizes), dump(vals), "", "待复核"))
        refresh(db, cursor.lastrowid, "首次提取", "")
        return cursor.lastrowid


def classify(db, ident, payload):
    with db:
        db.execute("BEGIN IMMEDIATE")
        d = detail(db, ident)
        if payload["version"] != d["version"]:
            raise ValueError("档案已有更新，请刷新后核对。")
        pages = payload["invoice_pages"]
        if not isinstance(pages, list) or not pages or any(
            type(p) is not int or not 1 <= p <= len(d["pages"]) for p in pages
        ):
            raise ValueError("请至少选择一页发票正文。")
        pages = sorted(set(pages))
        if pages == d["invoice_pages"]:
            return
        raw = db.execute("SELECT pdf FROM docs WHERE id=?", (ident,)).fetchone()[0]
        fields, _ = extract(raw, pages)
        vals = {k: d["vals"][k] if f == d["fields"][k] else f["value"] for k,f in fields.items()}
        db.execute("""INSERT INTO classification VALUES(?,?,?) ON CONFLICT(doc)
                   DO UPDATE SET invoice_pages=excluded.invoice_pages""",
                   (ident,dump(pages),dump(d["fields"])))
        db.execute("UPDATE docs SET fields=?, vals=?, state='待复核' WHERE id=?",
                   (dump(fields), dump(vals), ident))
        changes = [f"{LABELS[k]}（{d['vals'][k] or '待确认'} → {vals[k] or '待确认'}，"
                   f"原始页 {d['fields'][k]['page'] or '无'} → {fields[k]['page'] or '无'}）"
                   for k in LABELS if fields[k] != d["fields"][k]]
        refresh(db, ident, "重新分类并提取", "正文原始页：" + "、".join(map(str,pages)) +
                "。受影响字段：" + ("、".join(changes) or "无") + "。")


def review(db, ident, payload, fields_only=False):
    vals = payload["values"]
    state = "待复核" if fields_only else payload["state"]
    note = payload.get("note", "")
    if set(vals) != set(LABELS) or (not fields_only and state not in ("通过", "退回")) or not isinstance(note, str):
        raise ValueError("复核内容不完整。")
    if any(not isinstance(v, str) or len(v)>500 for v in vals.values()):
        raise ValueError("字段长度应在 500 字以内。")
    vals = {k: v.strip() for k,v in vals.items()}
    if any(vals[k] and not AMOUNT.fullmatch(vals[k]) for k in MONEY):
        raise ValueError("金额请填写有效数字，最多两位小数；读不到可留空。")
    with db:
        cursor = db.execute("UPDATE docs SET vals=?,state=? WHERE id=? AND version=?",
                            (dump(vals), state, ident, payload["version"]))
        if cursor.rowcount != 1:
            raise ValueError("档案已有更新，请刷新后核对。")
        refresh(db, ident, "保存字段" if fields_only else state, note.strip())
        decisions = payload.get("decisions", {})
        if not isinstance(decisions, dict) or any(k not in ("amount","duplicate","missing") or
                v not in ("认可系统结果","有异议") for k,v in decisions.items()):
            raise ValueError("规则人工结果无效。")
        if decisions and not fields_only:
            db.execute("""INSERT INTO rule_reviews SELECT MAX(seq), ? FROM events WHERE doc=?""",
                       (dump(decisions),ident))
        notes = payload.get("rule_notes", {})
        if not isinstance(notes,dict) or any(k not in ("amount","duplicate","missing") or
                not isinstance(v,str) or len(v)>4000 for k,v in notes.items()):
            raise ValueError("每条规则备注最多 4000 字。")
        if notes and not fields_only:
            db.execute("INSERT INTO review_notes SELECT MAX(seq), ? FROM events WHERE doc=?",
                       (dump(notes),ident))


def detail(db, ident):
    row = db.execute("SELECT id,name,fields,pages,vals,result,state,version FROM docs WHERE id=?", (ident,)).fetchone()
    if not row:
        raise ValueError("档案不存在。")
    data = dict(row)
    for k in ("fields","pages","vals","result"):
        data[k] = json.loads(data[k])
    classification = db.execute("SELECT * FROM classification WHERE doc=?", (ident,)).fetchone()
    data["invoice_pages"] = json.loads(classification["invoice_pages"]) if classification else list(range(1,len(data["pages"])+1))
    data["initial_fields"] = json.loads(classification["initial_fields"]) if classification else data["fields"]
    data["matches"] = []
    if "duplicate" in data["result"]["alerts"]:
        key = duplicate_key(data["vals"])
        data["matches"] = [r["id"] for r in db.execute("SELECT id,vals FROM docs WHERE id<>?",(ident,))
                           if duplicate_key(json.loads(r["vals"])) == key]
    data["rules"] = rule_details(data["vals"], data["matches"])
    history = db.execute("""SELECT at,action,note,vals,result,decisions,notes FROM events
                         LEFT JOIN rule_reviews ON rule_reviews.event=seq
                         LEFT JOIN review_notes ON review_notes.event=seq WHERE doc=? ORDER BY seq DESC""",(ident,))
    data["events"] = [dict(at=e["at"],action=e["action"],note=e["note"],values=json.loads(e["vals"]),
                           result=json.loads(e["result"]),decisions=json.loads(e["decisions"] or "{}"),
                           rule_notes=json.loads(e["notes"] or "{}")) for e in history]
    return data
