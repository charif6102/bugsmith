"""Self-contained HTML report (no CDN, works offline): charts as inline SVG + trajectory viewer."""

from __future__ import annotations

import html
import json
import re
import time
from pathlib import Path
from typing import Any

esc = html.escape

OUTCOME_COLORS = {
    "resolved": "#2e8b57", "partial_fix": "#d9a400", "wrong_fix": "#d0473a",
    "broke_existing_tests": "#8e3fbf", "no_change": "#9a9a9a", "api_error": "#5b6b7f",
}
OUTCOME_LABELS = {
    "resolved": "Resolved", "partial_fix": "Partial fix", "wrong_fix": "Wrong fix",
    "broke_existing_tests": "Broke tests", "no_change": "No change", "api_error": "API error",
}
ROLE_COLORS = {"solo": "#3b6fd8", "planner": "#7b4fd6", "coder": "#3b6fd8", "reviewer": "#d0473a", "coach": "#d9a400"}

CSS = """
:root{--bg:#f7f6f2;--card:#fff;--ink:#17171c;--muted:#6b6b74;--line:#e4e2da;--code:#f1f0ea;--accent:#2e8b57}
@media (prefers-color-scheme:dark){:root{--bg:#111215;--card:#1a1b20;--ink:#ececf1;--muted:#9b9ba6;--line:#2c2d34;--code:#22232a}}
*{box-sizing:border-box}body{font:15px/1.5 ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;margin:0;background:var(--bg);color:var(--ink)}
main{max-width:1180px;margin:0 auto;padding:2rem 1.2rem 4rem}h1{font-size:1.9rem;margin:.2rem 0}h2{margin-top:2.4rem;font-size:1.25rem}
.sub{color:var(--muted)}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:1rem}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:1rem 1.1rem}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:.8rem;margin:1.2rem 0}
.kpi{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:.8rem 1rem}.kpi b{display:block;font-size:1.6rem}
.kpi span{color:var(--muted);font-size:.85rem}
table{border-collapse:collapse;width:100%}td,th{padding:.45rem .5rem;border-bottom:1px solid var(--line);text-align:left;font-size:.92rem}
th{color:var(--muted);font-weight:600}td.num,th.num{text-align:right;font-variant-numeric:tabular-nums}
code{font:12.5px ui-monospace,SFMono-Regular,Consolas,monospace}
pre{background:var(--code);padding:.7rem;overflow:auto;font:12px/1.45 ui-monospace,Consolas,monospace;border-radius:8px;white-space:pre-wrap;word-break:break-word;margin:.4rem 0}
pre.diff .add{color:#2e8b57}pre.diff .del{color:#d0473a}pre.diff .hunk{color:#7b4fd6}
details.run{background:var(--card);border:1px solid var(--line);border-radius:10px;margin:.45rem 0;padding:.55rem .9rem}
details.run>summary{cursor:pointer;list-style:none}details.run>summary::-webkit-details-marker{display:none}
.badge{display:inline-block;padding:.05rem .5rem;border-radius:99px;font-size:.75rem;font-weight:700;color:#fff;margin-right:.35rem}
.step{border-left:3px solid var(--line);padding:.1rem 0 .1rem .8rem;margin:.5rem 0}.step .thought{font-style:italic;color:var(--muted)}
.legend span{display:inline-flex;align-items:center;margin-right:.9rem;font-size:.82rem;color:var(--muted)}
.legend i{width:10px;height:10px;border-radius:3px;display:inline-block;margin-right:.3rem}
svg text{fill:var(--ink);font-family:inherit}svg .muted{fill:var(--muted)}svg .grid{stroke:var(--line)}
.filters{display:flex;gap:.5rem;flex-wrap:wrap;margin:.6rem 0}.filters select,.filters input{background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:8px;padding:.35rem .5rem}
"""


def badge(outcome: str) -> str:
    return f"<span class='badge' style='background:{OUTCOME_COLORS.get(outcome, '#777')}'>{esc(OUTCOME_LABELS.get(outcome, outcome))}</span>"


def diff_html(patch: str) -> str:
    out = []
    for line in (patch or "(no changes)").splitlines():
        cls = "add" if line.startswith("+") and not line.startswith("+++") else \
              "del" if line.startswith("-") and not line.startswith("---") else \
              "hunk" if line.startswith("@@") else ""
        out.append(f"<span class='{cls}'>{esc(line)}</span>" if cls else esc(line))
    return "<pre class='diff'>" + "\n".join(out) + "</pre>"


def bar_chart(summary: list[dict[str, Any]]) -> str:
    if not summary:
        return ""
    row_h, label_w, width = 34, 210, 620
    h = 30 + row_h * len(summary)
    bar_w = width - label_w - 70
    parts = [f"<svg viewBox='0 0 {width} {h}' width='100%' role='img' aria-label='Resolve rate by agent'>"]
    for x in range(0, 101, 25):
        gx = label_w + bar_w * x / 100
        parts.append(f"<line class='grid' x1='{gx}' x2='{gx}' y1='18' y2='{h - 4}'/>"
                     f"<text class='muted' x='{gx}' y='12' font-size='10' text-anchor='middle'>{x}%</text>")
    for i, s in enumerate(summary):
        y = 22 + i * row_h
        name = s["config"] if len(s["config"]) <= 30 else s["config"][:28] + "…"
        parts.append(f"<text x='{label_w - 8}' y='{y + 15}' font-size='12' text-anchor='end'>{esc(name)}</text>")
        parts.append(f"<rect x='{label_w}' y='{y + 3}' width='{bar_w * s['hidden_test_rate'] / 100:.1f}' height='18' rx='4' fill='#2e8b57' opacity='.22'><title>hidden tests passed: {s['hidden_test_rate']}%</title></rect>")
        parts.append(f"<rect x='{label_w}' y='{y + 3}' width='{bar_w * s['rate'] / 100:.1f}' height='18' rx='4' fill='#2e8b57'><title>resolved: {s['rate']}%</title></rect>")
        parts.append(f"<text x='{label_w + bar_w * max(s['rate'], s['hidden_test_rate']) / 100 + 6:.1f}' y='{y + 16}' font-size='12' font-weight='700'>{s['rate']}%</text>")
    parts.append("</svg>")
    return "".join(parts)


def outcome_chart(summary: list[dict[str, Any]]) -> str:
    if not summary:
        return ""
    row_h, label_w, width = 30, 210, 620
    h = 10 + row_h * len(summary)
    bar_w = width - label_w - 20
    parts = [f"<svg viewBox='0 0 {width} {h}' width='100%' role='img' aria-label='Outcomes by agent'>"]
    for i, s in enumerate(summary):
        y = 6 + i * row_h
        name = s["config"] if len(s["config"]) <= 30 else s["config"][:28] + "…"
        parts.append(f"<text x='{label_w - 8}' y='{y + 14}' font-size='12' text-anchor='end'>{esc(name)}</text>")
        x = float(label_w)
        for o, n in s["outcomes"].items():
            if not n:
                continue
            w = bar_w * n / s["total"]
            parts.append(f"<rect x='{x:.1f}' y='{y + 2}' width='{max(w - 2, 1):.1f}' height='18' rx='3' fill='{OUTCOME_COLORS[o]}'>"
                         f"<title>{OUTCOME_LABELS[o]}: {n}</title></rect>")
            if w > 22:
                parts.append(f"<text x='{x + w / 2 - 1:.1f}' y='{y + 15}' font-size='11' text-anchor='middle' style='fill:#fff'>{n}</text>")
            x += w
    parts.append("</svg>")
    legend = "".join(f"<span><i style='background:{c}'></i>{OUTCOME_LABELS[o]}</span>" for o, c in OUTCOME_COLORS.items())
    return "".join(parts) + f"<div class='legend'>{legend}</div>"


def effort_chart(summary: list[dict[str, Any]]) -> str:
    """For free models (no $ cost): how much work each agent needed per task."""
    rows = "".join(
        f"<tr><td><code>{esc(s['config'])}</code></td><td class='num'>{s['avg_steps']}</td>"
        f"<td class='num'>{s['avg_seconds'] / 60:.1f} min</td><td class='num'>{s['total_tokens']:,}</td></tr>"
        for s in summary)
    return ("<p class='sub'>All models in this run were free, so here is the effort each agent spent per task instead of cost.</p>"
            "<table><tr><th>Agent</th><th class='num'>Avg tool calls</th><th class='num'>Avg time</th>"
            f"<th class='num'>Tokens</th></tr>{rows}</table>")


def scatter_chart(summary: list[dict[str, Any]]) -> str:
    pts = [s for s in summary if s["total_cost"] > 0]
    if len(pts) < 2:
        return effort_chart(summary)
    w, h, pad = 520, 300, 46
    max_c = max(s["total_cost"] for s in pts) * 1.15
    parts = [f"<svg viewBox='0 0 {w} {h}' width='100%' role='img' aria-label='Cost versus resolve rate'>"]
    for x in range(0, 101, 25):
        gy = h - pad - (h - 2 * pad) * x / 100
        parts.append(f"<line class='grid' x1='{pad}' x2='{w - 10}' y1='{gy}' y2='{gy}'/><text class='muted' x='{pad - 6}' y='{gy + 4}' font-size='10' text-anchor='end'>{x}%</text>")
    parts.append(f"<text class='muted' x='{(w + pad) / 2}' y='{h - 8}' font-size='11' text-anchor='middle'>total cost ($) →</text>")
    for s in pts:
        cx = pad + (w - pad - 20) * s["total_cost"] / max_c
        cy = h - pad - (h - 2 * pad) * s["rate"] / 100
        parts.append(f"<circle cx='{cx:.1f}' cy='{cy:.1f}' r='6' fill='#3b6fd8'><title>{esc(s['config'])}: {s['rate']}% for ${s['total_cost']:.4f}</title></circle>"
                     f"<text x='{cx + 9:.1f}' y='{cy + 4:.1f}' font-size='10'>{esc(s['config'][:28])}</text>")
    parts.append("</svg>")
    return "".join(parts)


def heatmap(rows: list[dict[str, Any]], summary: list[dict[str, Any]]) -> str:
    tasks = list(dict.fromkeys(r["task"] for r in rows))
    head = "".join(f"<th class='num' title='{esc(s['config'])}'>{i + 1}</th>" for i, s in enumerate(summary))
    body = []
    for t in tasks:
        cells = []
        for s in summary:
            r = next((r for r in rows if r["config"] == s["config"] and r["task"] == t), None)
            if r is None:
                cells.append("<td></td>")
                continue
            frac = r.get("hidden_tests_passed", 0) / max(1, r.get("hidden_tests_total", 1))
            color = OUTCOME_COLORS.get(r.get("outcome", ""), "#777")
            cells.append(f"<td class='num' title='{esc(r.get('outcome', ''))}' style='background:{color}{'' if r['resolved'] else '33'};"
                         f"color:{'#fff' if r['resolved'] else 'inherit'}'>{r.get('hidden_tests_passed', 0)}/{r.get('hidden_tests_total', 0)}</td>")
            _ = frac
        diff = rows[[x["task"] for x in rows].index(t)]["difficulty"]
        body.append(f"<tr><td><code>{esc(t)}</code> <small class='sub'>{esc(diff)}</small></td>{''.join(cells)}</tr>")
    keys = " · ".join(f"<b>{i + 1}</b> = {esc(s['config'])}" for i, s in enumerate(summary))
    return f"<table><tr><th>Task</th>{head}</tr>{''.join(body)}</table><p class='sub' style='font-size:.85rem'>{keys}</p>"


def trajectory_html(traj: list[dict[str, Any]]) -> str:
    out, last_attempt = [], None
    for s in traj:
        if s.get("attempt") != last_attempt and s.get("attempt") is not None:
            last_attempt = s.get("attempt")
            out.append(f"<h4 style='margin:.9rem 0 .2rem'>Attempt {last_attempt}</h4>")
        role = s.get("role", "solo")
        color = ROLE_COLORS.get(role, "#777")
        thought = f"<div class='thought'>{esc((s.get('thought') or '')[:1500])}</div>" if s.get("thought") else ""
        if s.get("tool"):
            args = s.get("args", {})
            arg_txt = json.dumps(args, indent=1)[:2000]
            out.append(f"<div class='step' style='border-color:{color}'><span class='badge' style='background:{color}'>{esc(role)}</span>"
                       f"<b>#{s.get('step')} {esc(s['tool'])}</b>{thought}<pre>{esc(arg_txt)}</pre>"
                       f"<pre>{esc((s.get('output') or '')[:2500])}</pre></div>")
        else:
            out.append(f"<div class='step' style='border-color:{color}'><span class='badge' style='background:{color}'>{esc(role)}</span>"
                       f"<b>#{s.get('step')} (no tool call)</b>{thought}</div>")
    return "".join(out) or "<p class='sub'>No trajectory recorded.</p>"


def _safe(name: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "_", name).strip("_")


def render_html(rows: list[dict[str, Any]], out_dir: Path | None = None, title: str = "Bugsmith benchmark report") -> str:
    from .evaluate import summarize
    summary = summarize(rows)
    n_tasks = len({r["task"] for r in rows})
    best = summary[0] if summary else None
    total_cost = sum(r["cost"] for r in rows)
    kpis = [
        (f"{best['rate']}%" if best else "-", f"best resolve rate<br>{esc(best['config'][:40]) if best else ''}"),
        (str(n_tasks), "benchmark tasks"),
        (str(len(summary)), "agent configurations"),
        (str(len(rows)), "graded runs"),
        (f"${total_cost:.2f}", "total API cost"),
    ]
    kpi_html = "".join(f"<div class='kpi'><b>{v}</b><span>{label}</span></div>" for v, label in kpis)
    table = "".join(
        f"<tr><td class='num'>{i}</td><td><code>{esc(s['config'])}</code></td><td class='num'>{s['resolved']}/{s['total']}</td>"
        f"<td class='num'><b>{s['rate']}%</b></td><td class='num'>{s['hidden_test_rate']}%</td>"
        f"<td class='num'>{' · '.join(f'{k}: {v}' for k, v in s['by_difficulty'].items())}</td>"
        f"<td class='num'>{'-' if s['self_check_precision'] is None else str(s['self_check_precision']) + '%'}</td>"
        f"<td class='num'>{s['avg_steps']}</td><td class='num'>${s['total_cost']:.4f}</td>"
        f"<td class='num'>{'-' if s['cost_per_fix'] is None else '$' + format(s['cost_per_fix'], '.4f')}</td></tr>"
        for i, s in enumerate(summary, 1))
    runs = []
    for r in rows:
        traj = []
        if out_dir is not None:
            f = out_dir / "trajectories" / f"{_safe(r['config'])}__{r['task']}.json"
            if f.exists():
                traj = json.loads(f.read_text(encoding="utf-8")).get("trajectory", [])
        attempts = "".join(
            f"<li>Attempt {a['attempt']}: finished={a['finished']}, tests pass={a['visible_tests_pass']}, "
            f"reviewer={a['reviewer_approved']}, accepted={a['accepted']}</li>" for a in r.get("attempt_log", []))
        runs.append(
            f"<details class='run' data-config='{esc(r['config'])}' data-outcome='{esc(r.get('outcome', ''))}' data-task='{esc(r['task'])}'>"
            f"<summary>{badge(r.get('outcome', ''))}<code>{esc(r['config'])}</code> · <b>{esc(r['task'])}</b> "
            f"<span class='sub'>({esc(r['difficulty'])} · hidden {r.get('hidden_tests_passed', 0)}/{r.get('hidden_tests_total', 0)} · "
            f"{r['steps']} steps · ${r['cost']:.4f} · {r['seconds']}s)</span></summary>"
            f"<p><b>Agent's summary:</b> {esc(r.get('summary') or '-')}</p>"
            + (f"<p style='color:#d0473a'><b>Error:</b> {esc(r['error'])}</p>" if r.get("error") else "")
            + (f"<ul class='sub'>{attempts}</ul>" if attempts else "")
            + f"<h4>Patch</h4>{diff_html(r.get('patch', ''))}"
            + (f"<h4>Hidden test output</h4><pre>{esc(r.get('hidden_output', ''))}</pre>" if not r["resolved"] else "")
            + f"<h4>Trajectory</h4>{trajectory_html(traj)}</details>")
    configs = "".join(f"<option>{esc(s['config'])}</option>" for s in summary)
    outcomes = "".join(f"<option value='{o}'>{esc(OUTCOME_LABELS[o])}</option>" for o in OUTCOME_LABELS)
    return f"""<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{esc(title)}</title><style>{CSS}</style></head><body><main>
<h1>🔨 {esc(title)}</h1>
<p class="sub">Generated {esc(time.strftime('%Y-%m-%d %H:%M'))}. A task counts as resolved only if the original tests <b>and</b> the hidden tests
(never shown to the agent) pass after its patch. Self-check precision = how often the agent was right when it claimed its fix was verified.</p>
<div class="kpis">{kpi_html}</div>
<div class="grid"><div class="card"><h3 style="margin-top:0">Resolve rate <small class="sub">(light bar: hidden tests passed)</small></h3>{bar_chart(summary)}</div>
<div class="card"><h3 style="margin-top:0">How runs ended</h3>{outcome_chart(summary)}</div></div>
<h2>Leaderboard</h2><div class="card" style="overflow:auto"><table>
<tr><th class="num">#</th><th>Agent</th><th class="num">Resolved</th><th class="num">Rate</th><th class="num">Hidden tests</th><th class="num">By difficulty</th>
<th class="num">Self-check precision</th><th class="num">Avg steps</th><th class="num">Cost</th><th class="num">Cost / fix</th></tr>{table}</table></div>
<div class="grid" style="margin-top:1rem"><div class="card"><h3 style="margin-top:0">Per task</h3>{heatmap(rows, summary)}</div>
<div class="card"><h3 style="margin-top:0">{'Cost vs. accuracy' if sum(1 for x in summary if x['total_cost'] > 0) >= 2 else 'Effort per task'}</h3>{scatter_chart(summary)}</div></div>
<h2>Every run</h2>
<div class="filters"><select id="fc"><option value="">All agents</option>{configs}</select>
<select id="fo"><option value="">All outcomes</option>{outcomes}</select><input id="ft" placeholder="Filter by task…"></div>
<div id="runs">{''.join(runs)}</div>
</main><script>
const fc=document.getElementById('fc'),fo=document.getElementById('fo'),ft=document.getElementById('ft');
function f(){{for(const d of document.querySelectorAll('#runs details')){{
 const ok=(!fc.value||d.dataset.config===fc.value)&&(!fo.value||d.dataset.outcome===fo.value)&&(!ft.value||d.dataset.task.includes(ft.value));
 d.style.display=ok?'':'none';}}}}
[fc,fo,ft].forEach(e=>e.addEventListener('input',f));
</script></body></html>"""
