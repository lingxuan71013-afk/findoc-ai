"""采购交易与旧单票档案共用 SQLite，使用独立表。每个提交保存一版完整判断。"""
import hashlib
import json
from datetime import datetime, timezone
from purchase_extract import KINDS, read_pages, summarize
from purchase_rules import evaluate
from fields import MONEY, AMOUNT


def setup(db):
    db.executescript("""
    CREATE TABLE IF NOT EXISTS purchases(id INTEGER PRIMARY KEY,name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS purchase_files(id INTEGER PRIMARY KEY, purchase INTEGER, name TEXT,
      digest TEXT, bytes BLOB, pages TEXT, UNIQUE(purchase,digest));
    CREATE TABLE IF NOT EXISTS purchase_versions(purchase INTEGER, rev INTEGER, at TEXT, action TEXT,
      state TEXT, PRIMARY KEY(purchase,rev));
    """)


def save(db,cid,s,action):
    s["rev"]+=1
    db.execute("INSERT INTO purchase_versions VALUES(?,?,?,?,?)",
               (cid,s["rev"],datetime.now(timezone.utc).isoformat(timespec="seconds"),action,json.dumps(s,ensure_ascii=False)))


def create(db,name):
    if not isinstance(name,str) or not name.strip() or len(name)>120:raise ValueError("请输入 1–120 字的交易名称。")
    with db:
        cid=db.execute("INSERT INTO purchases(name) VALUES(?)",(name.strip(),)).lastrowid
        save(db,cid,dict(rev=0,status="整理中",layout={},docs={},rules={},opinions={},note="",info="",updated=[]),"建立交易")
    return cid


def state(db,cid,rev=None):
    row=db.execute("SELECT state FROM purchase_versions WHERE purchase=? AND (? IS NULL OR rev=?) ORDER BY rev DESC LIMIT 1",(cid,rev,rev)).fetchone()
    if not row:raise ValueError("找不到交易或记录版本。")
    return json.loads(row[0])


def pages(db,cid):
    out=[]
    for row in db.execute("SELECT id,name,pages FROM purchase_files WHERE purchase=? ORDER BY id",(cid,)):
        for p in json.loads(row["pages"]):
            out.append(dict(p,id=f"{row['id']}-{p['page']}",file=row["name"]))
    return out


def detail(db,cid,rev=None):
    s=state(db,cid,rev)
    s["name"]=db.execute("SELECT name FROM purchases WHERE id=?",(cid,)).fetchone()[0]
    s["pages"]=[{k:v for k,v in p.items() if k not in ("hits","text","kind")} for p in pages(db,cid) if p["id"] in s["layout"]]
    s["history"]=[dict(r) for r in db.execute("SELECT rev,at,action FROM purchase_versions WHERE purchase=? ORDER BY rev DESC",(cid,))]
    return s


def recheck(s,previous):
    rules=evaluate(s["docs"])
    def signature(docs,r):
        return [docs.get(n,{}).get("fields",{}).get(k) for n,k in r["refs"]]
    s["updated"]=[k for k,r in rules.items() if r!=s["rules"].get(k) or signature(previous,r)!=signature(s["docs"],r)]
    s["rules"]=rules
    s["opinions"]={k:v for k,v in s["opinions"].items() if k in rules and k not in s["updated"]}
    s["status"]="待审核";s["note"]=""


def import_files(db, cid, rev, files, *, single=False):
    def current():
        snapshot = state(db, cid)
        if rev != snapshot["rev"]:
            raise ValueError("交易已有更新，请刷新后重新核对。")
        if snapshot["status"] in ("通过", "退回"):
            raise ValueError("交易已完成，请先解锁。")
        return snapshot

    current()
    known = {row[0] for row in db.execute("SELECT digest FROM purchase_files WHERE purchase=?", (cid,))}
    pending, results = [], []
    for name, data in files:
        digest = hashlib.sha256(data).hexdigest()
        if digest in known:
            results.append(dict(name=name, status="重复"))
            continue
        try:
            if not data.startswith(b"%PDF-"):
                raise ValueError("请选择文字型 PDF。")
            parsed = read_pages(data)
        except Exception as exc:
            reason = str(exc) if isinstance(exc, ValueError) else "无法读取 PDF，请检查是否加密或损坏。"
            if single:
                raise ValueError(reason) from exc
            results.append(dict(name=name, status="失败", reason=reason))
            continue
        known.add(digest)
        pending.append((name, digest, data, parsed))
        results.append(dict(name=name, status="已导入"))

    with db:
        db.execute("BEGIN IMMEDIATE")
        s = current()
        if pending:
            last_group = {}
            for role in s["layout"].values():
                kind = role["kind"]
                last_group[kind] = max(last_group.get(kind, 0), role["group"])
            added = []
            for name, digest, data, parsed in pending:
                fid = db.execute("INSERT INTO purchase_files(purchase,name,digest,bytes,pages) VALUES(?,?,?,?,?)",
                                 (cid, name, digest, data, json.dumps(parsed, ensure_ascii=False))).lastrowid
                groups = {}
                for p in parsed:
                    kind = p["kind"]
                    if kind not in groups:
                        last_group[kind] = groups[kind] = last_group.get(kind, 0) + 1
                    pid = f"{fid}-{p['page']}"
                    s["layout"][pid] = dict(kind=kind, group=groups[kind], rotation=0)
                    added.append(dict(p, id=pid))
            previous = s["docs"]
            s["docs"] = {**previous, **summarize(added, s["layout"], {})}
            recheck(s, previous)
            save(db, cid, s, "补充上传 · " + pending[0][0] if single else f"批量导入 {len(pending)} 份材料")
        return dict(rev=s["rev"], files=results)


def mutate(db,cid,action,rev,payload=None,data=None,filename=None):
    if action=="upload":
        return import_files(db,cid,rev,[(filename,data)],single=True)
    with db:
        db.execute("BEGIN IMMEDIATE")
        s=state(db,cid)
        if rev!=s["rev"]:raise ValueError("交易已有更新，请刷新后重新核对。")
        locked=s["status"] in ("通过","退回")
        if locked and action!="unlock":raise ValueError("交易已完成，请先解锁。")
        previous=s["docs"]
        if action=="layout":
            layout=payload["layout"]
            if set(layout)!=set(s["layout"]):raise ValueError("页面列表已变化。")
            for v in layout.values():
                if v["kind"] not in KINDS or type(v["group"])!=int or not 1<=v["group"]<=999 or v.get("rotation") not in (0,90,180,270):raise ValueError("类别、组号或方向无效。")
            s["layout"]=layout;message="保存分类并解析"
        elif action=="rerun":
            for row in db.execute("SELECT id,bytes FROM purchase_files WHERE purchase=?",(cid,)).fetchall():
                parsed=read_pages(row["bytes"])
                db.execute("UPDATE purchase_files SET pages=? WHERE id=?",(json.dumps(parsed,ensure_ascii=False),row["id"]))
            message="重新读取原件，按当前分组重跑解析和规则"
        elif action=="fields":
            import copy
            s["docs"]=copy.deepcopy(previous)
            for change in payload["changes"]:
                k,v=change["key"],change["value"]
                if not isinstance(v,str) or len(v)>2000:raise ValueError("字段值过长。")
                if k in MONEY and v and not AMOUNT.fullmatch(v):raise ValueError("金额最多两位小数。")
                d=s["docs"][change["doc"]]
                field=d["fields"][k]
                field["value"]=v.strip()
                if "manual" in change:
                    pid,box=change["manual"]["pid"],change["manual"]["box"]
                    p=next((p for p in pages(db,cid) if p["id"]==pid and pid in d["pages"]),None)
                    if not p or len(box)!=4 or not (0<=box[0]<box[2]<=p["width"] and 0<=box[1]<box[3]<=p["height"]):
                        raise ValueError("框选区域必须位于本单据原页内。")
                    field["manual"]=dict(pid=pid,page=p["page"],box=box,raw="人工框选区域")
            message="修正字段并重查"
        elif action in ("draft","finish"):
            opinions=payload["opinions"]
            for k,v in opinions.items():
                if k not in s["rules"] or v["decision"] not in ("","认可系统结果","有异议") or not isinstance(v["note"],str):raise ValueError("人工意见无效。")
            s.update(opinions=opinions,info=payload["info"],note=payload["note"])
            message="保存审核草稿"
            if action=="finish":
                if not s["rules"] or payload["status"] not in ("通过","退回"):raise ValueError("需要可审核的单据和最终决定。")
                s["status"]=payload["status"];message="审核完成 · "+s["status"]
        elif action=="unlock":
            if not locked:raise ValueError("当前交易已可编辑。")
            s["status"]="待审核";message="解锁交易"
        else:raise ValueError("未知操作。")
        if action in ("layout","rerun"):
            s["docs"]=summarize(pages(db,cid),s["layout"],previous)
        if action in ("layout","rerun","fields"):recheck(s,previous)
        save(db,cid,s,message)
