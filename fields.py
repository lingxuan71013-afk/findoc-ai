"""标签和数值同一行的文字型发票。证据保留在原页坐标系内。"""
from io import BytesIO
import re
from threading import Lock
import pdfplumber

LABELS = dict(supplier="供应商", number="发票号", date="开票日期", currency="币种",
              net="未税金额", tax="税额", total="含税总额")
ALIASES = dict(supplier="Supplier|Vendor|供应商", number="Invoice No\\.?|Invoice Number|发票号(?:码)?",
               date="Invoice Date|开票日期", currency="Currency|币种",
               net="Subtotal|Net Amount|未税金额", tax="Tax Amount|Tax|税额",
               total="Invoice Total|Total Due|Grand Total|含税总额")
MONEY = ("net", "tax", "total")
AMOUNT = re.compile(r"-?(?:\d{1,3}(?:,\d{3}){1,4}|\d{1,15})(?:\.\d{1,2})?")
RENDER_LOCK = Lock()  # PDFium 要求同一进程内按顺序渲染。
PATTERNS = {key: re.compile(r"^(?:" + alias + r")\s*[:：]\s*(.+)$", re.I)
            for key, alias in ALIASES.items()}


def extract(data, invoice_pages=None):
    hits = {key: [] for key in LABELS}
    readable = False
    sizes = []
    try:
        with pdfplumber.open(BytesIO(data)) as pdf:
            if not 1 <= len(pdf.pages) <= 40:
                raise ValueError("每次支持 1 至 40 页 PDF。")
            for index, page in enumerate(pdf.pages, 1):
                if max(page.width, page.height) > 2500:
                    raise ValueError("页面尺寸超出当前支持范围。")
                sizes.append([page.width, page.height])
                if invoice_pages is not None and index not in invoice_pages:
                    continue
                for line in page.extract_text_lines(return_chars=False):
                    raw = line["text"].strip()
                    readable |= bool(raw)
                    for key, pattern in PATTERNS.items():
                        match = pattern.fullmatch(raw)
                        if not match:
                            continue
                        value = match[1].strip()
                        if key in MONEY and not AMOUNT.fullmatch(value):
                            value = ""
                        hits[key].append(dict(value=value, raw=raw, page=index, source="标签规则",
                                              box=[line["x0"]-page.bbox[0], line["top"]-page.bbox[1],
                                                   line["x1"]-page.bbox[0], line["bottom"]-page.bbox[1]]))
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError("无法读取 PDF，请选择未加密、可复制文字的 PDF 发票。") from exc
    if not readable:
        raise ValueError("未读到文字。当前支持可选中、可复制文字的 PDF，扫描件请改用文字版。")
    fields = {}
    for key, candidates in hits.items():
        if candidates and len({c["value"] for c in candidates}) == 1:
            fields[key] = candidates[0]
        else:
            fields[key] = dict(value="", raw=" / ".join(f"第 {c['page']} 页 · {c['raw']}" for c in candidates),
                               page=candidates[0]["page"] if candidates else None,
                               box=None, source="标签规则", candidates=candidates)
    return fields, sizes


def page_image(data, number, width=1100):
    with RENDER_LOCK, pdfplumber.open(BytesIO(data)) as pdf:
        page = pdf.pages[number - 1]
        img = page.to_image(width=width, force_mediabox=True, antialias=True)
        out = BytesIO()
        img.original.save(out, format="PNG")
        return out.getvalue()
