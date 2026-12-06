"""启动本机工作台：python app.py"""
import json
import os
import re
from contextlib import closing
from email import policy
from email.parser import BytesParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit
from fields import LABELS, page_image
from storage import classify, connect, detail, review, upload
import purchase_store as purchases

ROOT = Path(__file__).resolve().parent
DB = os.environ.get("FINDOC_DB", ROOT / "data" / "findoc.sqlite3")
ASSETS = {"/": ("index.html","text/html"), "/style.css": ("style.css","text/css"),
          "/purchase": ("purchase.html","text/html"), "/purchase.js": ("purchase.js","text/javascript"),
          "/purchase.css": ("purchase.css","text/css"),
          "/desk.js": ("desk.js","text/javascript")}


class Desk(BaseHTTPRequestHandler):
    def send_bytes(self, data, mime, code=200):
        self.send_response(code)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(data)

    def json(self, value, code=200):
        self.send_bytes(json.dumps(value, ensure_ascii=False).encode(), "application/json; charset=utf-8", code)

    def do_GET(self):
        path = urlsplit(self.path).path
        example = re.fullmatch(r"/purchase-example/([123])/([1-4])",path)
        if example:
            folder,names = {
                "1":("采购交易",["采购合同","供应商发票","入库单"]),
                "2":("到货交接",["采购合同","供应商发票","出库单","货权转移证明"]),
                "3":("分批到货",["采购合同","供应商发票","入库单-01","入库单-02"])
            }[example[1]]
            index=int(example[2])-1
            if index>=len(names):
                self.json(dict(error="样本不存在。"),404)
                return
            self.send_bytes((ROOT/"samples"/folder/(names[index]+".pdf")).read_bytes(),"application/pdf")
            return
        if path in ASSETS:
            name, mime = ASSETS[path]
            self.send_bytes((ROOT / "web" / name).read_bytes(), mime+"; charset=utf-8")
            return
        with closing(connect(DB)) as db:
            if path.startswith("/api/purchases"):
                purchases.setup(db)
                try:
                    if path=="/api/purchases":
                        self.json([dict(r) for r in db.execute("SELECT id,name FROM purchases ORDER BY id DESC")])
                        return
                    route=re.fullmatch(r"/api/purchases/(\d+)(?:/version/(\d+)|/(?:page|thumb)/(\d+)-(\d+))?",path)
                    if not route:raise ValueError("未知交易资源。")
                    cid=int(route[1])
                    if route[3]:
                        row=db.execute("SELECT bytes,pages FROM purchase_files WHERE purchase=? AND id=?",(cid,int(route[3]))).fetchone()
                        if not row or not 1<=int(route[4])<=len(json.loads(row["pages"])):raise ValueError("原始页不存在。")
                        self.send_bytes(page_image(row["bytes"],int(route[4]),320 if "/thumb/" in path else 1100),"image/png")
                    else:self.json(purchases.detail(db,cid,int(route[2]) if route[2] else None))
                except ValueError as exc:self.json(dict(error=str(exc)),400)
                return
            if path == "/docs":
                rows = db.execute("SELECT id,name,state FROM docs ORDER BY id DESC")
                self.json(dict(labels=LABELS, docs=[dict(r) for r in rows]))
                return
            m = re.fullmatch(r"/docs/(\d+)(?:/(pdf|page/(\d+)))?",path)
            if m:
                try:
                    if not m[2]:
                        self.json(detail(db,int(m[1])))
                        return
                    row = db.execute("SELECT pdf,pages FROM docs WHERE id=?", (int(m[1]),)).fetchone()
                    if not row:
                        raise ValueError("档案不存在。")
                    raw = row["pdf"]
                    if m[2]=="pdf":
                        self.send_bytes(raw,"application/pdf")
                        return
                    if 1 <= int(m[3]) <= len(json.loads(row["pages"])):
                        self.send_bytes(page_image(raw,int(m[3])), "image/png")
                        return
                except ValueError as exc:
                    self.json(dict(error=str(exc)),400)
                    return
        self.json(dict(error="找不到该资源。"),404)

    def do_POST(self):
        try:
            origin = self.headers.get("Origin")
            if origin and origin != f"http://127.0.0.1:{self.server.server_port}":
                raise ValueError("请在本地工作台提交。")
            length = int(self.headers.get("Content-Length", "0"))
            batch = re.fullmatch(r"/api/purchases/(\d+)/batch", self.path)
            limit = 12 * 1024 * 1024
            if not 0 < length <= limit + (65536 if batch else 0):
                raise ValueError("请选择 12 MB 以内的文件。")
            data = self.rfile.read(length)
            with closing(connect(DB)) as db:
                if self.path.startswith("/api/purchases"):
                    purchases.setup(db)
                    if self.path=="/api/purchases":
                        cid=purchases.create(db,json.loads(data)["name"])
                    elif batch:
                        if self.headers.get_content_type() != "multipart/form-data":
                            raise ValueError("请选择要导入的材料。")
                        header = self.headers["Content-Type"].encode("ascii")
                        form = BytesParser(policy=policy.default).parsebytes(b"Content-Type: " + header + b"\r\n\r\n" + data)
                        files = [(unquote(p.get_filename())[:200], p.get_payload(decode=True))
                                 for p in form.iter_parts() if p.get_filename() and p.get_param("name",header="content-disposition")=="file"]
                        if not 1 <= len(files) <= 16 or any(not isinstance(raw,bytes) or len(raw)>limit for _,raw in files):
                            raise ValueError("每批支持 1–16 份材料，每份最多 12 MB。")
                        self.json(purchases.import_files(db, int(batch[1]), int(self.headers["X-Version"]), files))
                        return
                    else:
                        route=re.fullmatch(r"/api/purchases/(\d+)/(upload|layout|fields|draft|finish|unlock|rerun)",self.path)
                        if not route:raise ValueError("操作不存在。")
                        cid=int(route[1])
                        if route[2]=="upload":
                            purchases.mutate(db,cid,"upload",int(self.headers["X-Version"]),data=data,filename=unquote(self.headers.get("X-Filename","材料.pdf"))[:200])
                        else:
                            payload=json.loads(data)
                            purchases.mutate(db,cid,route[2],payload["rev"],payload)
                    self.json(dict(id=cid));return
                if self.path == "/docs" and self.headers.get_content_type()=="application/pdf":
                    if b"%PDF-" not in data[:1024]:
                        raise ValueError("请选择可复制文字的 PDF 发票。")
                    ident = upload(db,data,unquote(self.headers.get("X-Filename", "invoice.pdf"))[:200])
                else:
                    match = re.fullmatch(r"/docs/(\d+)/(classify|fields|review)",self.path)
                    if not match or self.headers.get_content_type() != "application/json":
                        raise ValueError("请求格式错误。")
                    ident = int(match[1])
                    payload = json.loads(data)
                    if match[2] == "classify":
                        classify(db,ident,payload)
                    else:
                        review(db,ident,payload,fields_only=match[2]=="fields")
                self.json(dict(id=ident))
        except (ValueError, KeyError, TypeError) as exc:
            self.json(dict(error=str(exc)),400)


if __name__ == "__main__":
    port = int(os.environ.get("FINDOC_PORT", "8765"))
    server = ThreadingHTTPServer(("127.0.0.1",port),Desk)
    print(f"FinDoc AI  http://127.0.0.1:{port}   Ctrl+C 退出",flush=True)
    server.serve_forever()
