import tempfile
import unittest
from pathlib import Path
from contextlib import closing
from storage import connect
from make_purchase_samples import material
from purchase_store import create, detail, import_files, mutate, setup
from purchase_rules import upper_amount
from purchase_rules import evaluate
from purchase_extract import read_pages, summarize
from collections import Counter


class Procurement(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.folder=Path(self.tmp.name)
        self.db=connect(self.folder/"cases.db");setup(self.db)
        self.addCleanup(self.db.close)
        self.cid=create(self.db,"办公耗材采购")
        self.add_materials()

    def add_materials(self,batch="1205",fault=True):
        for kind in ("采购合同","供应商发票","入库单"):
            f=material(kind,self.folder,batch,fault)
            mutate(self.db,self.cid,"upload",self.get()["rev"],data=f.read_bytes(),filename=f.name)

    def get(self):return detail(self.db,self.cid)

    def send(self,action,**payload):mutate(self.db,self.cid,action,self.get()["rev"],payload)

    def test_matching_evidence_and_rerun(self):
        s=self.get()
        failed=[r for r in s["rules"].values() if r["status"]=="未通过"]
        self.assertEqual(len(failed),3)
        self.assertIn("100.00 元",s["rules"]["供应商发票 1|amount"]["reason"])
        self.assertEqual({r["title"] for r in failed},{"金额合计核对","BK-05 · 商品名称","BK-05 · 本次入库量上限"})
        refs=s["rules"]["采购合同 1|入库单 1|line/BK-05/item"]["refs"]
        evidence=[s["docs"][d]["fields"][k]["evidence"][0] for d,k in refs]
        self.assertNotEqual(evidence[0]["pid"],evidence[1]["pid"])
        self.assertTrue(all(x["box"][2]>x["box"][0] for x in evidence))
        self.send("fields",changes=[dict(doc="供应商发票 1",key="total",value="1,060.00")])
        self.send("rerun")
        self.assertEqual(self.get()["rules"]["供应商发票 1|amount"]["status"],"通过")
        self.assertEqual(detail(self.db,self.cid,s["rev"])["rules"]["供应商发票 1|amount"]["status"],"未通过")

    def test_classification_rotation_and_manual_region(self):
        s=self.get();key="采购合同 1";pid=s["docs"][key]["pages"][-1]
        self.send("fields",changes=[dict(doc=key,key="buyer_seal",value="待补签",manual=dict(pid=pid,box=[51,80,115,112]))])
        self.send("rerun")
        self.assertEqual(self.get()["docs"][key]["fields"]["buyer_seal"]["manual"]["pid"],pid)
        layout=s["layout"];layout[pid].update(kind="附件",rotation=90)
        self.send("layout",layout=layout)
        result=self.get()
        self.assertEqual(result["docs"][key]["fields"]["terms"]["value"],"")
        self.assertNotIn("manual",result["docs"][key]["fields"]["buyer_seal"])
        self.assertEqual(result["pages"][1]["page"],2)
        self.assertEqual(result["layout"][pid]["rotation"],90)

    def test_revision_lock_and_persistence(self):
        rev=self.get()["rev"];key="供应商发票 1|amount"
        self.send("finish",opinions={key:dict(decision="认可系统结果",note="多计100元")},info="已验货",note="请重开",status="退回")
        with self.assertRaisesRegex(ValueError,"解锁"):self.send("rerun")
        with self.assertRaisesRegex(ValueError,"更新"):mutate(self.db,self.cid,"unlock",rev,{})
        with closing(connect(self.folder/"cases.db")) as fresh:
            self.assertEqual(detail(fresh,self.cid)["opinions"][key]["note"],"多计100元")
        self.send("unlock")
        self.assertEqual(detail(self.db,self.cid,rev+1)["status"],"退回")

    def test_supplement_duplicate_and_clean_batch(self):
        count=len(self.get()["pages"])
        self.add_materials()
        self.assertEqual(len(self.get()["pages"]),count)
        self.add_materials("1206",False)
        s=self.get();self.assertEqual(len(s["docs"]),6)
        self.assertEqual(s["rules"]["供应商发票 2|amount"]["status"],"通过")
        self.send("fields",changes=[dict(doc="供应商发票 2",key="number",value="HY-INV-1205")])
        self.assertEqual(self.get()["rules"]["供应商发票 2|duplicate"]["status"],"未通过")
        self.send("fields",changes=[dict(doc="供应商发票 2",key="tax",value="")])
        self.assertEqual(self.get()["rules"]["供应商发票 2|amount"]["status"],"待补核")

    def test_uppercase(self):
        self.assertEqual(upper_amount("壹拾陆万元整"),160000)
        self.assertIsNone(upper_amount("待商定"))
        self.assertIsNone(upper_amount("壹贰元整"))

    def test_partial_batch_retry_and_stale_version(self):
        content=material("采购合同",self.folder,batch="new").read_bytes()
        files=[("坏文件.pdf",b"bad"),("新合同.pdf",content),("重命名.pdf",content)]
        rev=self.get()["rev"]
        result=import_files(self.db,self.cid,rev,files)
        self.assertEqual([r["status"] for r in result["files"]],["失败","已导入","重复"])
        self.assertEqual(result["rev"],rev+1)
        with self.assertRaisesRegex(ValueError,"更新"):
            import_files(self.db,self.cid,rev,files)
        retry=import_files(self.db,self.cid,rev+1,files)
        self.assertEqual([r["status"] for r in retry["files"]],["失败","重复","重复"])
        self.assertEqual(retry["rev"],rev+1)
        with closing(connect(self.folder/"cases.db")) as fresh:
            self.assertEqual(len(detail(fresh,self.cid)["pages"]),6)

    def test_batch_layouts(self):
        totals=Counter()
        for i in range(24):
            packet=[]
            for kind in ("采购合同","供应商发票","入库单"):
                file=material(kind,self.folder,str(6000+i),bool(i%2),i)
                for p in read_pages(file.read_bytes()):
                    packet.append(dict(p,id=str(len(packet)+1)))
            ds=summarize(packet,{p["id"]:dict(kind=p["kind"],group=1) for p in packet},{})
            result=evaluate(ds)
            actual={k for k,r in result.items() if r["status"]=="未通过"}
            expected={"供应商发票 1|amount","采购合同 1|入库单 1|line/BK-05/item","入库单 1|qty|BK-05"} if i%2 else set()
            self.assertEqual(actual,expected)
            self.assertFalse(any(r["status"]=="待补核" for r in result.values()))
            totals.update(r["status"] for r in result.values())
        self.assertEqual(totals,{"通过":492,"未通过":36})

    def test_transfer_table_totals(self):
        for k in ("出库单","货权转移证明"):
            f=material(k,self.folder)
            mutate(self.db,self.cid,"upload",self.get()["rev"],data=f.read_bytes(),filename=f.name)
        s=self.get()
        for n,k in [("出库单 1","outbound"),("货权转移证明 1","transfer")]:
            self.assertTrue(s["docs"][n]["fields"][k]["value"])
            self.assertEqual(s["rules"][n+"|link"]["status"],"通过")

    def test_split_receipts_and_ambiguous_evidence(self):
        self.cid=create(self.db,"分批收货")
        for kind,i in (("采购合同",0),("供应商发票",0),("入库单",1),("入库单",2)):
            f=material(kind,self.folder,batch="1212",fault=False,receipt=i)
            mutate(self.db,self.cid,"upload",self.get()["rev"],data=f.read_bytes(),filename=f.name)
        rev=self.get()["rev"]
        mutate(self.db,self.cid,"upload",rev,data=f.read_bytes(),filename="第二批改名.pdf")
        self.assertEqual(self.get()["rev"],rev)
        k="采购合同 1|cumulative|PP-A4";s=self.get()
        self.assertEqual([key for key,r in s["rules"].items() if r["status"]=="未通过"],[k])
        self.assertIn("超收 1 箱",s["rules"][k]["reason"])
        self.assertEqual(len(s["rules"][k]["refs"]),3)
        self.assertEqual(s["rules"]["采购合同 1|cumulative|BK-05"]["status"],"通过")
        for key,value in [("line/PP-A4/qty",""),("line/PP-A4/unit","包"),("delivery","RK-1212-01")]:
            old=s["docs"]["入库单 2"]["fields"][key]["value"]
            self.send("fields",changes=[dict(doc="入库单 2",key=key,value=value)])
            self.assertEqual(self.get()["rules"][k]["status"],"待补核")
            self.send("fields",changes=[dict(doc="入库单 2",key=key,value=old)])
        self.send("fields",changes=[dict(doc="入库单 2",key="line/PP-A4/qty",value="4")])
        self.assertEqual(self.get()["rules"][k]["status"],"通过")
        self.assertEqual(detail(self.db,self.cid,rev)["rules"][k]["status"],"未通过")
