"""生成同一采购订单的三份虚构往来单据。"""
from pathlib import Path
from reportlab.pdfgen.canvas import Canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfbase.cidfonts import UnicodeCIDFont

OUT=Path(__file__).resolve().parent/"samples"/"采购交易"
SELLER="栖岸办公用品有限公司"
BUYER="禾页设计事务有限公司"
if Path("C:/Windows/Fonts/simhei.ttf").exists():
    pdfmetrics.registerFont(TTFont("PurchaseCN","C:/Windows/Fonts/simhei.ttf"));FONT="PurchaseCN"
else:
    pdfmetrics.registerFont(UnicodeCIDFont("STSong-Light"));FONT="STSong-Light"


def material(kind, folder=OUT, batch="1205", fault=True, variant=0, receipt=0, *, bulk=False):
    folder.mkdir(parents=True,exist_ok=True)
    path=folder/((batch+"-" if bulk else "")+kind+(f"-{receipt:02d}" if receipt else "")+".pdf")
    c=Canvas(str(path),pagesize=(595,842),invariant=1)
    c.setTitle(kind+" · 测试材料")
    def line(x,y,text,size=12):
        c.setFont(FONT,size);c.drawString(x,y,text)
    def head(title,num):
        color={"供应商发票":(.50,.21,.17),"采购合同":(.10,.21,.33),"入库单":(.13,.31,.24),
               "出库单":(.26,.23,.40),"货权转移证明":(.30,.24,.16)}[kind]
        c.setFillColorRGB(*color);c.setStrokeColorRGB(*color)
        line(46,780,title,25)
        line(46,750,"禾页设计  /  办公耗材采购　　"+num,11)
        c.line(46,738,548,738);c.line(46,735,548,735)
        line(387,790,{"供应商发票":"销售结算联","采购合同":"采购及供应协议",
             "入库单":"仓储管理 · 验收入库","出库单":"仓储管理 · 提货出库","货权转移证明":"交接双方留存联"}[kind],11)
        line(46,32,"虚构交易　·　仅供审单测试　　　　　　　　　　　　　"+str(c.getPageNumber()),10)
    def attrs(items,y):
        y-=variant%3*8
        if variant%2 and len(items)>3:
            items=list(items)
            keys=[items.pop(0),items.pop(0)]
            for x,(k,v) in zip((48,300),keys):line(x,y,k+"："+v,11)
            y-=23
        for k,v in items:
            line(48,y,k+"："+v);y-=23
        return y
    def table(y):
        xs=[46,139,311,366,447,549]
        rows=[["商品编码","商品名称","单位","数量","未税单价"],
              ["PP-A4","A4 复印纸 80g","箱","10","80.00"],
              ["BK-05","中性笔 0.5mm","盒","5","40.00"]]
        if kind=="入库单" and fault:
            rows[2][1]="圆珠笔 0.7mm";rows[2][3]="6"
        if kind=="入库单" and receipt:
            rows[1][3],rows[2][3]=("6","3") if receipt==1 else ("5","2")
        if kind=="供应商发票":
            xs=[46,116,232,271,310,372,439,481,549]
            for row,extra in zip(rows,[["未税金额","税率","税额"],["800.00","6%","48.00"],["200.00","6%","12.00"]]):
                row.extend(extra)
        if kind in ("出库单","入库单","货权转移证明"):
            for row,loc in zip(rows,["库位 / 批号","A-03 / 2412","C-07 / 2412"]):row[-1]=loc
        if bulk:
            rows[0][:2]=["物料编码","物料名称"] if variant%2 else ["商品编码","商品名称"]
            for row,spec in zip(rows,["规格型号","80g","0.5mm"]):row[4]=spec
        if variant%3==1:
            for row in rows:row[2],row[3]=row[3],row[2]
        c.saveState();c.setFillColorRGB(.92,.94,.91);c.rect(xs[0],y-27,xs[-1]-xs[0],27,fill=1,stroke=0);c.restoreState()
        for i,row in enumerate(rows):
            for j,v in enumerate(row):line(xs[j]+5,y-i*27-18,v,10)
        for x in xs:c.line(x,y,x,y-len(rows)*27)
        for i in range(len(rows)+1):c.line(xs[0],y-i*27,xs[-1],y-i*27)
    po="HY-PO-"+batch
    head(kind,po)
    fields=[("合同编号",po),("采购方",BUYER),("供方",SELLER)]
    if kind=="采购合同":
        y=attrs(fields+[("签订日期","2026-12-01"),("币种","CNY"),("合同金额","1,060.00"),("大写金额","壹仟零陆拾元整")],705)
        table(y-10);line(46,392,"一、交付与验收",15);line(46,360,"供方于 12 月 4 日前送至一号库。采购员按商品编码、规格和数量验收。",11)
        line(46,328,"二、包装与替换",15)
        line(46,300,"复印纸按整箱交付，书写工具须按约定规格供货。替换品须取得采购方确认。",11)
        line(46,257,"三、单据交接",15)
        line(46,228,"送货清单随货同行。仓库签收后，供应方按本次验收的货物开具结算单据。",11)
        line(46,155,"续页载明付款条件及签署信息。",10)
        c.showPage();head("采购合同 · 结算与签署",po)
        attrs([("付款条款","到货验收后 30 日内，以人民币银行转账支付。"),("签署人","林禾、顾舟（虚构）")],690)
        line(46,510,"双方确认本合同明细表和到货签收记录作为结算依据。")
        line(46,572,"结算联系人：林禾（采购）　／　顾舟（供方）",11)
        line(46,398,"采购方经办：林禾　　　　　　　供方经办：顾舟")
        c.roundRect(48,260,205,98,7);c.roundRect(281,260,205,98,7)
        line(62,331,"采购方签署栏",11);line(295,331,"供方签署栏",11)
        c.saveState();c.setStrokeColorRGB(.65,.24,.21);c.setFillColorRGB(.65,.24,.21)
        c.circle(413,298,28);c.circle(413,298,25);line(393,294,"模拟用章",10);c.restoreState()
    elif kind=="供应商发票":
        y=attrs([("发票号","HY-INV-"+batch),("开票日期","2026-12-04")]+fields+[("币种","CNY")],708)
        table(y-10)
        totals=[("未税金额","1,000.00"),("税额","60.00"),("含税总额","1,160.00" if fault else "1,060.00")]
        if variant%4==3:
            for j,(label,value) in enumerate(totals):
                x=46+160*j
                c.rect(x,366,160,54);c.line(x,393,x+160,393)
                line(x+9,402,label);line(x+9,376,value)
        else:attrs(totals,410)
        line(46,246,"收款单位："+SELLER);line(46,215,"业务摘要：十二月办公物料配送，随附入库签收单。")
        c.rect(46,139,503,48);line(57,166,"备注　　纸张与书写用品分项结算。币种为人民币。",11)
        line(46,100,"开票经办：顾舟　　　　　　　　　　　　　复核：许宁",11)
    elif kind=="入库单":
        receipt_no="RK-"+batch+(f"-{receipt:02d}" if receipt else "")
        receive_date="2026-12-05" if receipt==2 else "2026-12-04"
        y=attrs([("入库单号",receipt_no),("收货日期",receive_date),("仓库","办公耗材一号库")]+fields,694)
        table(y-20);line(46,380,"到货情况：外箱完好，按实点数入库。")
        line(46,310,"送货经办：顾舟　　　　　　　　仓库签收：方晴")
        c.rect(46,180,503,80);line(58,236,"点收记录：纸品存放 A 区，文具存放 C 区。",11)
        line(58,203,"复点签字：方晴　　　　　　　　采购核对：____________",11)
        if bulk:
            line(46,142,"签发日期：2026-12-4")
            line(298,100,"签发日期：2026-12-04")
    elif kind=="出库单":
        y=attrs([("出库单号","CK-"+batch),("发货日期","2026-12-03"),("仓库","供方成品库")]+fields,699)
        table(y-18);line(46,360,"运输方式：同城配送。随货附签收联一份。")
        line(46,290,"仓库复核：顾舟　　　　　　　提货经办：周帆")
    elif kind=="货权转移证明":
        y=attrs([("货权证明号","ZQ-"+batch),("转移日期","2026-12-04")]+fields,697)
        table(y-20);line(46,392,"双方确认上述批次已交付，所列物料货权随签收移转至采购方。")
        line(46,320,"移交经办：顾舟　　　　　　　接收经办：林禾")
    else:raise ValueError("未知材料类型")
    c.save();return path


if __name__=="__main__":
    import argparse
    parser=argparse.ArgumentParser(description="生成虚构的采购审单样本")
    parser.add_argument("--packets",type=int,help="每组生成合同、发票、入库单各一份")
    parser.add_argument("--output",type=Path,default=OUT.parents[1]/"data"/"批量样本")
    args=parser.parse_args()
    if args.packets is not None:
        if not 1<=args.packets<=999:parser.error("组数应在 1–999 之间")
        for i in range(args.packets):
            for kind in ("采购合同","供应商发票","入库单"):
                material(kind,args.output,f"DEMO-{i+1:03}",fault=i%4==3,variant=i,bulk=True)
        print(f"{args.packets*3} 份 PDF · {args.output.resolve()}")
        raise SystemExit
    for kind in ("采购合同","供应商发票","入库单"):material(kind)
    for kind in ("采购合同","供应商发票","出库单","货权转移证明"):
        material(kind,OUT.parent/"到货交接",batch="1210",fault=False,variant=3)
    for kind,receipt in (("采购合同",0),("供应商发票",0),("入库单",1),("入库单",2)):
        material(kind,OUT.parent/"分批到货",batch="1212",fault=False,variant=2,receipt=receipt)
