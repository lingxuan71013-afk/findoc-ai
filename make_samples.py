"""重新制作虚构的演示票和留出评估票。"""
from pathlib import Path
from reportlab.lib.colors import HexColor
from reportlab.pdfgen.canvas import Canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont

ROOT = Path(__file__).resolve().parent
pdfmetrics.registerFont(UnicodeCIDFont("STSong-Light"))


def make(path, number, supplier, total, total_label="Invoice Total", attachment=False):
    path.parent.mkdir(exist_ok=True, parents=True)
    c = Canvas(str(path),pagesize=(460,490),invariant=1)
    c.setTitle(number+" - fictional supplier invoice")
    if attachment:
        c.setFillColor(HexColor("#183F42")); c.rect(0,397,460,93,fill=1,stroke=0)
        c.setFillColorRGB(1,1,1);c.setFont("Helvetica-Bold",24)
        c.drawString(32,445,"Quotation / Attachment")
        c.setFont("STSong-Light",12);c.drawString(32,418,"附件：报价摘录（虚构测试材料）")
        c.setFillColor(HexColor("#243B40"));c.setFont("Helvetica",14)
        c.drawString(32,352,"Supplier: "+supplier)
        c.drawString(32,310,"Invoice Total: 1,060.00")
        c.setFont("STSong-Light",12);c.drawString(32,235,"本页为报价附件，正式发票见原始第 2 页。")
        c.showPage()
    c.setFillColor(HexColor("#183F42")); c.rect(0,397,460,93,fill=1,stroke=0)
    c.setFillColorRGB(1,1,1);c.setFont("Helvetica-Bold",24);c.drawString(32,445,"Supplier Invoice")
    c.setFont("STSong-Light",11);c.drawString(32,419,"供应商发票   /   虚构作品集样本")
    c.setFillColor(HexColor("#243B40"));c.setFont("Helvetica",13)
    lines=[("Supplier",supplier),("Invoice No",number),("Invoice Date","2026-11-18"),("Currency","CNY"),
           ("Net Amount","1,000.00"),("Tax Amount","60.00"),(total_label,total)]
    for i,(label,value) in enumerate(lines):
        y=355-i*42
        c.setStrokeColor(HexColor("#D7E3E0"));c.line(32,y-12,428,y-12)
        c.setFont("Helvetica-Bold" if i==6 else "Helvetica",14)
        c.drawString(32,y,label+":");c.drawString(176,y,value)
    c.setFont("Helvetica",9);c.drawString(32,30,"FICTITIOUS DOCUMENT   /   PORTFOLIO DEMONSTRATION ONLY")
    c.save()


if __name__ == "__main__":
    make(ROOT/"samples/03-invoice-with-attachment.pdf","FD-26003","Fern Atlas Supply Ltd.","1,160.00",attachment=True)
    make(ROOT/"samples/01-normal.pdf","FD-26001","Cedar Kite Supply Ltd.","1,060.00")
    make(ROOT/"samples/02-difference.pdf","FD-26002","Lumen Fern Supply Ltd.","1,160.00")
    make(ROOT/"evaluation/holdout/03-new-label.pdf","QA-31001","Moss Arc Supply Ltd.","1,160.00","Balance Due")
    make(ROOT/"evaluation/holdout/04-alt-label.pdf","QA-31002","Reed Moon Supply Ltd.","1,060.00","Total Due")
