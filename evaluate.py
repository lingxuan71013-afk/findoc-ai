"""固定答案与运行结果逐项对照；可传入另一个同签名的提取器。"""
import json
from pathlib import Path
from fields import extract
from rules import check, duplicate_key

BASE = Path(__file__).resolve().parent/"evaluation"


def evaluate(extractor=extract):
    cases = json.loads((BASE/"gold.json").read_text(encoding="utf-8"))
    predictions = []
    for case in cases:
        fields,_ = extractor((BASE/case["file"]).read_bytes())
        predictions.append({k:v["value"] for k,v in fields.items()})
    correct = total = 0
    for index,(case,values) in enumerate(zip(cases,predictions)):
        key = duplicate_key(values)
        matches = [i+1 for i,v in enumerate(predictions) if i!=index and all(key) and duplicate_key(v)==key]
        actual = set(check(values,matches)["alerts"])
        wanted = set(case["risks"])
        wrong = [k for k,v in case["values"].items() if values[k]!=v]
        total += len(values)
        correct += len(values)-len(wrong)
        print(case["file"], "字段错误",wrong,"风险误报",sorted(actual-wanted),"风险漏报",sorted(wanted-actual))
    print(f"字段正确数 / 字段总数 = {correct} / {total}")


if __name__ == "__main__":
    evaluate()
