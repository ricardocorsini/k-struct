"""Cliente local da CLI v1: duplica a altura de uma seção e compara a flecha.

Exemplo: python examples/automation/variar_secao.py --solver /caminho/oofem
Não exige pacotes Python externos e nunca modifica o projeto original.
"""
import argparse
import copy
import hashlib
import json
import os
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
parser = argparse.ArgumentParser()
parser.add_argument("--node", default="node")
parser.add_argument("--cli", type=Path, default=ROOT / "dist-automation" / "kstruct.mjs")
parser.add_argument("--project", type=Path, default=Path(__file__).with_name("viga-reference.kstruct.json"))
parser.add_argument("--solver", default=os.environ.get("OOFEM_BIN"))
args = parser.parse_args()
if not args.solver:
    parser.error("Informe --solver ou OOFEM_BIN.")
original = args.project.read_bytes()
base = json.loads(original)
changed = copy.deepcopy(base)
if changed["sections"][0]["shape"] != "rectangle":
    raise ValueError("O exemplo exige uma seção retangular.")
if any(p["selfWeight"]["enabled"] for p in base["loadPatterns"]):
    raise ValueError("Desative peso próprio para conferir a relação 1/8.")
changed["sections"][0]["height"] *= 2
rows = []
with tempfile.TemporaryDirectory(prefix="kstruct-python-") as temp:
    for label, project in [("original", base), ("altura_dobrada", changed)]:
        source = Path(temp) / (label + ".kstruct.json")
        source.write_text(json.dumps(project, ensure_ascii=False), encoding="utf-8")
        command = [args.node, str(args.cli), "analyze", "--input", str(source), "--case", project["analysisCases"][0]["id"], "--solver", str(Path(args.solver).resolve())]
        process = subprocess.run(command, text=True, encoding="utf-8", capture_output=True, timeout=90, shell=False)
        if process.returncode:
            raise RuntimeError(process.stderr)
        result = json.loads(process.stdout)
        member_id = project["members"][0]["id"]
        station = min(result["result"]["members"][member_id], key=lambda s: abs(s["t"] - 0.5))
        rows.append({"versao": label, "altura_m": project["sections"][0]["height"], "flecha_m": station["uz"], "revisao": result["revision"]})
ratio = rows[1]["flecha_m"] / rows[0]["flecha_m"]
assert abs(ratio - 1 / 8) < 1e-6, ratio
assert args.project.read_bytes() == original
print(json.dumps({"resultados": rows, "razao_flechas": ratio, "arquivo_original_sha256": hashlib.sha256(original).hexdigest(), "original_preservado": True}, ensure_ascii=False, indent=2))
