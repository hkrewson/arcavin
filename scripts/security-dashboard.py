"""Render the reviewed security ledger without publishing host reports."""
import csv
import re
import sys
from html import escape
from pathlib import Path

docs = Path(__file__).resolve().parents[1] / "docs"
stages = ["Implemented", "Local", "CI", "Deployed", "Runtime", "Independent"]
labels = {"yes":"Passed", "hold":"Blocked", "open":"Pending", "na":"N/A", "partial":"Partial"}
with (docs / "security-tracker.csv").open(newline="") as source:
    entries = list(csv.DictReader(source))
if not entries or len({r["ID"] for r in entries}) != len(entries):
    raise ValueError("Missing or duplicate control")
rows = []
for record in entries:
    r = {key:escape(value) for key,value in record.items()}
    if not re.fullmatch(r"[a-z0-9-]+\.md(#[a-z0-9-]+)?",r["Evidence"]) or not (docs / r["Evidence"].split("#")[0]).is_file():
        raise ValueError(r["ID"]+" missing evidence")
    state = [r[key] for key in stages]
    cells = "".join(f'<td class="{s}">{labels[s]}</td>' for s in state)
    rows.append(f"""<tr data-stage="{' '.join(state)}"><th scope="row"><a href="{r['Evidence']}">{r['ID']}</a> · {r['Work']}<small>{r['Release']} · {r['Reviewed UTC']}</small></th>{cells}
<td>{r['Follow-up']}<small>{r['Exception']}</small></td></tr>""")
titles = "".join(f"<th>{s}</th>" for s in stages)
page = f"""<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Arcavin security validation</title>
<style>
*{{box-sizing:border-box}}body{{background:#111b19;color:#eef7f2;font:15px/1.5 system-ui;margin:4vw}}
h1{{letter-spacing:-.03em;margin:0}}a{{color:#89dfc2}}small{{display:block;color:#b6c7c2;margin-top:6px;font-weight:400}}
section{{overflow:auto;max-height:73vh;margin:18px 0}}table{{border-collapse:collapse;width:100%;font-size:14px}}
th,td{{padding:14px 12px;border-bottom:1px solid #36504a;text-align:left;vertical-align:top}}
thead th{{position:sticky;top:0;background:#20332e}}th:first-child{{min-width:235px}}td:last-child{{min-width:300px}}
.yes{{color:#94e7bd}}.hold,strong{{color:#ffb697}}.open,.na{{color:#b6c7c2}}.partial{{color:#ffe4a6}}
select{{font:inherit;color:inherit;background:#20332e;padding:6px;margin:0 12px}}tr:hover{{background:#182a25}}
</style><main><h1>Security validation</h1>
<p><strong>Public access on hold</strong> · Reviewed evidence through {max(r['Reviewed UTC'] for r in entries)} UTC · <a href="security-tracker.csv">CSV ledger</a></p>
<label>Show <select id="filter"><option value="">All controls</option><option value="hold">Blocked</option><option value="partial">Partial</option><option value="local">Local work awaiting CI</option><option value="runtime">Runtime checks outstanding</option></select></label>
<span role="status" id="count">{len(rows)} controls</span>
<section tabindex="0" aria-label="Validation matrix"><table><thead><tr><th>Control and evidence</th>{titles}<th>Outstanding work and exceptions</th></tr></thead><tbody>
{chr(10).join(rows)}
</tbody></table></section>
<p>Each stage reflects recorded evidence. Pending includes unverified work. N/A means the stage does not apply. Follow the control ID for evidence. This offline snapshot does not poll hosts or approve exposure.</p></main>
<script>
const select=document.querySelector('select');
select.onchange=()=>{{
 let n=0;
 for(const row of document.querySelectorAll('tbody tr')){{
 const s=row.dataset.stage.split(' '),v=select.value;
 row.hidden=v==='local'?s[1]!=='yes'||s[2]!=='open':v==='runtime'?['yes','na'].includes(s[4]):!!v&&!s.includes(v);
 if(!row.hidden)n++;
 }}
 document.querySelector('#count').textContent=n+' of {len(rows)} controls';
}};
</script></html>
"""
out = docs / "security-dashboard.html"
if "--check" in sys.argv:
    if out.read_text()!=page:
        raise SystemExit("Refresh with python3 scripts/security-dashboard.py")
else:
    out.write_text(page)
