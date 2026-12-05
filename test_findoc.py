import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from io import BytesIO
from reportlab.pdfgen.canvas import Canvas
from fields import extract, page_image
from storage import classify, connect, detail, upload, review
from make_samples import make

BASE = Path(__file__).resolve().parent


class ReviewFlow(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name)/"review.db"
        self.db = connect(self.path)
        self.addCleanup(self.db.close)

    def sample(self, name):
        return upload(self.db,(BASE/"samples"/name).read_bytes(),name)

    def save(self, doc, state="退回", note="金额多计，请供应商复核。"):
        review(self.db,doc["id"],dict(values=doc["vals"],state=state,note=note,version=doc["version"]))

    def test_demo(self):
        normal = detail(self.db,self.sample("01-normal.pdf"))
        self.assertFalse(normal["result"]["alerts"])
        ident = self.sample("02-difference.pdf")
        doc = detail(self.db,ident)
        self.assertEqual(list(doc["result"]["alerts"]),["amount"])
        self.assertIn("100.00 元",doc["result"]["alerts"]["amount"])
        evidence = doc["fields"]["total"]
        self.assertEqual(evidence["page"],1)
        self.assertIn("1,160.00",evidence["raw"])
        self.assertGreater(evidence["box"][2],evidence["box"][0])
        self.save(doc)
        with closing(connect(self.path)) as fresh:
            saved=detail(fresh,ident)
            self.assertEqual(saved["state"],"退回")
            self.assertIn("多计",saved["events"][0]["note"])
        saved["vals"]["total"]="1060.00"
        self.save(saved,"通过","已复核")
        final=detail(self.db,ident)
        self.assertFalse(final["result"]["alerts"])
        self.assertEqual(final["fields"]["total"]["value"],"1,160.00")
        self.assertIn("amount",final["events"][1]["result"]["alerts"])
        with self.assertRaises(ValueError):
            self.save(saved)
        self.assertEqual(self.sample("02-difference.pdf"),ident)

    def test_duplicate_and_missing(self):
        ident=self.sample("01-normal.pdf")
        other=Path(self.tmp.name)/"another.pdf"
        make(other,"FD-26001","Cedar Kite Supply Ltd.","1,060.00","Unlabelled")
        doc=detail(self.db,upload(self.db,other.read_bytes(),other.name))
        self.assertEqual(set(doc["result"]["alerts"]),{"missing","duplicate"})
        self.assertIn("duplicate",detail(self.db,ident)["result"]["alerts"])
        doc["vals"]["number"]="FD-26003"
        self.save(doc)
        self.assertFalse(detail(self.db,ident)["result"]["alerts"])

    def test_scan_and_second_page(self):
        stream=BytesIO(); c=Canvas(stream); c.rect(20,20,20,20);c.showPage();c.save()
        with self.assertRaisesRegex(ValueError,"扫描件"):
            extract(stream.getvalue())
        stream=BytesIO();c=Canvas(stream);c.drawString(20,60,"Invoice");c.showPage()
        c.drawString(20,60,"Invoice Total: 1,160.00");c.save()
        raw=stream.getvalue(); fields,pages=extract(raw)
        self.assertEqual(len(pages),2)
        self.assertEqual(fields["total"]["page"],2)
        self.assertTrue(page_image(raw,2).startswith(b"\x89PNG"))

    def test_attachment_rule_history_and_missing_tax(self):
        ident=self.sample("03-invoice-with-attachment.pdf")
        d=detail(self.db,ident)
        self.assertEqual(d["rules"]["amount"]["status"],"待补核")
        classify(self.db,ident,dict(invoice_pages=[2],version=d["version"]))
        d=detail(self.db,ident)
        self.assertEqual(d["fields"]["total"]["page"],2)
        self.assertIn("含税总额",d["events"][0]["note"])
        self.assertIn("100.00 元",d["rules"]["amount"]["reason"])
        review(self.db,ident,dict(values=d["vals"],version=d["version"],state="退回",
               decisions={"amount":"认可系统结果"},rule_notes={"amount":"第2页原件已核实"},note="请重开"))
        d=detail(self.db,ident)
        d["vals"]["total"]="1060.00"
        d["vals"]["tax"]=""
        review(self.db,ident,dict(values=d["vals"],version=d["version"]),fields_only=True)
        with closing(connect(self.path)) as fresh:
            d=detail(fresh,ident)
            self.assertNotIn("amount",d["result"]["alerts"])
            self.assertEqual(d["rules"]["amount"]["status"],"待补核")
            self.assertIn("税额",d["rules"]["amount"]["reason"])
            self.assertEqual(d["events"][1]["rule_notes"]["amount"],"第2页原件已核实")
            self.assertEqual(d["events"][1]["action"],"退回")

    def test_legacy_history_opens_without_new_note_table(self):
        ident=self.sample("02-difference.pdf")
        self.save(detail(self.db,ident))
        self.db.execute("DROP TABLE review_notes")
        with closing(connect(self.path)) as fresh:
            d=detail(fresh,ident)
            self.assertEqual(d["events"][0]["action"],"退回")
            self.assertEqual(d["events"][0]["rule_notes"],{})
            self.assertEqual(d["rules"]["amount"]["status"],"未通过")

    def test_classification_reextract_and_rule_decision(self):
        stream=BytesIO()
        canvas=Canvas(stream)
        for total in ("100.00","200.00"):
            canvas.drawString(30,600,"Invoice Total: "+total)
            canvas.showPage()
        canvas.save()
        ident=upload(self.db,stream.getvalue(),"两页.pdf")
        doc=detail(self.db,ident)
        self.assertEqual(doc["vals"]["total"],"")
        classify(self.db,ident,dict(version=doc["version"],invoice_pages=[2]))
        doc=detail(self.db,ident)
        self.assertEqual(doc["fields"]["total"]["page"],2)
        self.assertEqual(doc["vals"]["total"],"200.00")
        self.assertEqual(doc["initial_fields"]["total"]["value"],"")
        review(self.db,ident,dict(values=doc["vals"],version=doc["version"],state="退回",
                                  decisions={"missing":"认可系统结果"},note="请补齐"))
        with closing(connect(self.path)) as fresh:
            saved=detail(fresh,ident)
            self.assertEqual(saved["invoice_pages"],[2])
            self.assertEqual(saved["events"][0]["decisions"],{"missing":"认可系统结果"})
        doc["vals"]["tax"]="20.00"
        review(self.db,ident,dict(values=doc["vals"],version=saved["version"]),fields_only=True)
        self.assertEqual(detail(self.db,ident)["state"],"待复核")


if __name__ == "__main__":
    unittest.main()
