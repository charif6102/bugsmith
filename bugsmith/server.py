"""Local web dashboard: browse past runs, launch new ones, and watch agents work live (SSE).

    python -m bugsmith serve            ->  http://127.0.0.1:8765

Standard library only. Binds to localhost by default; POST requests must come from the dashboard's
own origin so that other websites cannot start (paid) runs in the background.
"""

from __future__ import annotations

import json
import os
import re
import threading
import time
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlparse

from .evaluate import RunSpec, load_tasks, run_benchmark, summarize
from .strategies import STRATEGIES, SolveConfig

NAME_RE = re.compile(r"^[A-Za-z0-9._-]+$")


class LiveRun:
    def __init__(self, name: str, total: int):
        self.name = name
        self.total = total
        self.done = 0
        self.status = "running"
        self.error = ""
        self.events: list[dict[str, Any]] = []
        self.cond = threading.Condition()
        self.started = time.time()

    def push(self, job: str, event: dict[str, Any]) -> None:
        with self.cond:
            if event.get("type") == "done":
                self.done += 1
            self.events.append({"i": len(self.events), "job": job, "t": round(time.time() - self.started, 1), **event})
            self.cond.notify_all()

    def finish(self, status: str, error: str = "") -> None:
        with self.cond:
            self.status, self.error = status, error
            self.events.append({"i": len(self.events), "job": "", "type": "run_" + status, "error": error})
            self.cond.notify_all()


class State:
    def __init__(self, results: Path):
        self.results = results
        self.live: dict[str, LiveRun] = {}
        self.lock = threading.Lock()


def _list_runs(state: State) -> list[dict[str, Any]]:
    runs = []
    if state.results.is_dir():
        for d in sorted((p for p in state.results.iterdir() if p.is_dir()), key=lambda p: p.stat().st_mtime, reverse=True):
            item: dict[str, Any] = {"name": d.name, "live": d.name in state.live}
            res = d / "results.json"
            if res.exists():
                try:
                    data = json.loads(res.read_text(encoding="utf-8"))
                    item["generated"] = data.get("generated")
                    item["summary"] = data.get("summary", [])
                except (OSError, json.JSONDecodeError):
                    pass
            if d.name in state.live:
                lr = state.live[d.name]
                item.update(status=lr.status, done=lr.done, total=lr.total)
            elif "summary" not in item:
                continue
            runs.append(item)
    return runs


def _start_run(state: State, body: dict[str, Any]) -> dict[str, Any]:
    models = [m.strip() for m in str(body.get("models", "")).split(",") if m.strip()]
    strategies = [s for s in body.get("strategies", ["solo"]) if s in STRATEGIES] or ["solo"]
    if not models:
        raise ValueError("Enter at least one model id")
    if any(not m.startswith(("mock/", "ollama/", "nim:")) for m in models) and not os.environ.get("OPENROUTER_API_KEY"):
        raise ValueError("OPENROUTER_API_KEY is not set: add it to .env and restart the server")
    task_ids = body.get("tasks") or None
    tasks = load_tasks(task_ids)
    attempts = max(1, min(5, int(body.get("attempts", 1))))
    workers = max(1, min(16, int(body.get("workers", 2))))
    max_steps = max(5, min(80, int(body.get("max_steps", 30))))
    max_cost = float(body["max_cost"]) if body.get("max_cost") not in (None, "") else None
    name = f"run_{time.strftime('%Y%m%d_%H%M%S')}"
    out = state.results / name
    live = LiveRun(name, total=len(models) * len(strategies) * len(tasks))
    with state.lock:
        state.live[name] = live

    def worker() -> None:
        rows: list[dict[str, Any]] = []
        try:
            for strategy in strategies:
                specs = [RunSpec(m, strategy, attempts) for m in models]
                cfg = SolveConfig(strategy=strategy, attempts=attempts, max_steps=max_steps, max_cost=max_cost, verbose=False)
                rows += run_benchmark(specs, tasks, out, cfg, workers=workers, on_event=live.push)
            if len(strategies) > 1:
                from .evaluate import write_reports
                write_reports(rows, out)
            live.finish("finished")
        except Exception as e:
            traceback.print_exc()
            live.finish("failed", f"{type(e).__name__}: {e}")

    threading.Thread(target=worker, daemon=True, name=f"bench-{name}").start()
    return {"name": name, "total": live.total}


class Handler(BaseHTTPRequestHandler):
    server_version = "Bugsmith/0.2"
    state: State

    def log_message(self, fmt: str, *args: Any) -> None:
        pass

    # ---------- helpers
    def _send(self, code: int, body: bytes, ctype: str) -> None:
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, data: Any, code: int = 200) -> None:
        self._send(code, json.dumps(data).encode(), "application/json; charset=utf-8")

    def _file(self, path: Path) -> None:
        root = self.state.results.resolve()
        p = path.resolve()
        if root not in p.parents or not p.is_file():
            return self._json({"error": "not found"}, 404)
        ctype = "text/html; charset=utf-8" if p.suffix == ".html" else \
                "application/json; charset=utf-8" if p.suffix == ".json" else "text/plain; charset=utf-8"
        self._send(200, p.read_bytes(), ctype)

    # ---------- routes
    def do_GET(self) -> None:
        url = urlparse(self.path)
        parts = [unquote(p) for p in url.path.strip("/").split("/") if p]
        try:
            if not parts:
                return self._send(200, DASHBOARD_HTML.encode(), "text/html; charset=utf-8")
            if parts == ["api", "runs"]:
                return self._json(_list_runs(self.state))
            if parts == ["api", "tasks"]:
                return self._json([{"id": t.id, "title": t.title, "difficulty": t.difficulty,
                                    "hidden": t.hidden_test_count} for t in load_tasks()])
            if parts == ["api", "env"]:
                return self._json({"has_key": bool(os.environ.get("OPENROUTER_API_KEY") or os.environ.get("NVIDIA_API_KEY")),
                                   "providers": [n for n, k in (("OpenRouter", "OPENROUTER_API_KEY"),
                                                 ("NVIDIA", "NVIDIA_API_KEY")) if os.environ.get(k)],
                                   "default_model": os.environ.get("BUGSMITH_MODEL", ""),
                                   "strategies": list(STRATEGIES)})
            if len(parts) == 3 and parts[:2] == ["api", "runs"] and NAME_RE.match(parts[2]):
                res = self.state.results / parts[2] / "results.json"
                if not res.exists():
                    return self._json({"error": "not found"}, 404)
                data = json.loads(res.read_text(encoding="utf-8"))
                for r in data.get("runs", []):
                    r.pop("hidden_output", None)
                return self._json(data)
            if len(parts) == 3 and parts[:2] == ["api", "live"] and parts[2] in self.state.live:
                return self._stream(self.state.live[parts[2]])
            if len(parts) >= 2 and parts[0] == "runs" and all(NAME_RE.match(p) for p in parts[1:]):
                return self._file(self.state.results.joinpath(*parts[1:]))
            return self._json({"error": "not found"}, 404)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_POST(self) -> None:
        origin = self.headers.get("Origin")
        host = self.headers.get("Host", "")
        if origin and urlparse(origin).netloc != host:
            return self._json({"error": "cross-origin request refused"}, 403)
        if urlparse(self.path).path != "/api/start":
            return self._json({"error": "not found"}, 404)
        try:
            length = min(int(self.headers.get("Content-Length", 0)), 100_000)
            body = json.loads(self.rfile.read(length) or b"{}")
            return self._json(_start_run(self.state, body))
        except (ValueError, SystemExit, json.JSONDecodeError) as e:
            return self._json({"error": str(e)}, 400)

    def _stream(self, live: LiveRun) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        idx = int(self.headers.get("Last-Event-ID", 0) or 0)
        try:
            while True:
                with live.cond:
                    if idx >= len(live.events) and live.status == "running":
                        live.cond.wait(timeout=15)
                    new = live.events[idx:]
                    status = live.status
                if new:
                    for ev in new:
                        self.wfile.write(f"id: {ev['i'] + 1}\ndata: {json.dumps(ev)}\n\n".encode())
                    idx += len(new)
                else:
                    self.wfile.write(b": ping\n\n")
                self.wfile.flush()
                if status != "running" and idx >= len(live.events):
                    break
        except (BrokenPipeError, ConnectionResetError):
            pass


def serve(host: str = "127.0.0.1", port: int = 8765, results: Path = Path("results")) -> None:
    results.mkdir(parents=True, exist_ok=True)
    Handler.state = State(results)
    httpd = ThreadingHTTPServer((host, port), Handler)
    httpd.daemon_threads = True
    print(f"Bugsmith dashboard: http://{host}:{port}   (Ctrl+C to stop)")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nbye")
    finally:
        httpd.server_close()


DASHBOARD_HTML = r"""<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Bugsmith dashboard</title>
<style>
:root{--bg:#f7f6f2;--card:#fff;--ink:#17171c;--muted:#6b6b74;--line:#e4e2da;--code:#f1f0ea;--accent:#2e8b57;--blue:#3b6fd8}
@media (prefers-color-scheme:dark){:root{--bg:#111215;--card:#1a1b20;--ink:#ececf1;--muted:#9b9ba6;--line:#2c2d34;--code:#22232a}}
*{box-sizing:border-box}body{margin:0;font:14px/1.5 ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--ink)}
header{display:flex;align-items:center;gap:.8rem;padding:.9rem 1.4rem;border-bottom:1px solid var(--line);background:var(--card);position:sticky;top:0;z-index:2}
header h1{font-size:1.15rem;margin:0}header .pill{margin-left:auto}
.wrap{display:grid;grid-template-columns:340px 1fr;gap:1.2rem;padding:1.2rem 1.4rem;max-width:1500px;margin:0 auto}
@media(max-width:900px){.wrap{grid-template-columns:1fr}}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:1rem}
h2{font-size:1rem;margin:0 0 .7rem}label{display:block;font-size:.8rem;color:var(--muted);margin:.7rem 0 .25rem}
input,select{width:100%;padding:.45rem .55rem;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--ink);font:inherit}
.row{display:flex;gap:.5rem}.row>*{flex:1}
.chk{display:flex;gap:.8rem;flex-wrap:wrap}.chk label{display:flex;gap:.3rem;align-items:center;margin:0;color:var(--ink);font-size:.9rem}.chk input{width:auto}
button{margin-top:1rem;width:100%;padding:.6rem;border:0;border-radius:9px;background:var(--accent);color:#fff;font-weight:700;font:inherit;cursor:pointer}
button:disabled{opacity:.5;cursor:default}.pill{font-size:.75rem;padding:.15rem .55rem;border-radius:99px;background:var(--code);color:var(--muted)}
.ok{color:var(--accent)}.bad{color:#d0473a}.err{color:#d0473a;font-size:.85rem;margin-top:.5rem}
.tasks{max-height:220px;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:.35rem .5rem}
.tasks label{display:flex;gap:.4rem;margin:.15rem 0;color:var(--ink);font-size:.85rem}.tasks input{width:auto}
.runs{display:flex;flex-direction:column;gap:.5rem;margin-top:.8rem}
.runitem{padding:.55rem .7rem;border:1px solid var(--line);border-radius:9px;cursor:pointer}.runitem:hover,.runitem.sel{border-color:var(--blue)}
.runitem small{color:var(--muted)}
table{width:100%;border-collapse:collapse}td,th{padding:.4rem .45rem;border-bottom:1px solid var(--line);text-align:left}th{color:var(--muted);font-weight:600;font-size:.8rem}
.num{text-align:right;font-variant-numeric:tabular-nums}.bar{display:inline-block;vertical-align:middle;width:90px;height:8px;background:var(--code);border-radius:4px;overflow:hidden;margin-right:.4rem}.bar>i{display:block;height:100%;background:var(--accent)}
.progress{height:10px;background:var(--code);border-radius:5px;overflow:hidden;margin:.5rem 0}.progress>i{display:block;height:100%;background:var(--blue);transition:width .3s}
.jobs{display:grid;grid-template-columns:repeat(auto-fill,minmax(330px,1fr));gap:.7rem;margin-top:.8rem}
.job{border:1px solid var(--line);border-radius:10px;padding:.6rem .7rem;background:var(--bg);max-height:360px;display:flex;flex-direction:column}
.job .head{display:flex;justify-content:space-between;gap:.5rem;font-weight:700;font-size:.85rem}
.feed{overflow:auto;font:12px/1.4 ui-monospace,Consolas,monospace;margin-top:.4rem;flex:1}
.ev{padding:.15rem 0;border-bottom:1px dashed var(--line);white-space:pre-wrap;word-break:break-word}
.role{display:inline-block;font:700 10px ui-sans-serif,system-ui;padding:0 .35rem;border-radius:4px;color:#fff;margin-right:.3rem}
.badge{font-size:.72rem;font-weight:700;padding:.05rem .45rem;border-radius:99px;color:#fff}
a{color:var(--blue)}.muted{color:var(--muted)}
</style></head><body>
<header><h1>🔨 Bugsmith</h1><span class="muted">autonomous bug-fixing agents</span><span id="keypill" class="pill">…</span></header>
<div class="wrap">
<aside>
 <div class="card"><h2>Launch a benchmark run</h2>
  <label>Models (comma-separated: nim:&lt;id&gt;, ollama/&lt;name&gt;, OpenRouter ids, mock/oracle)</label><input id="models" placeholder="nim:auto, openrouter/free, mock/oracle">
  <label>Strategies</label><div class="chk" id="strats"></div>
  <div class="row"><div><label>Attempts</label><input id="attempts" type="number" min="1" max="5" value="1"></div>
  <div><label>Parallel</label><input id="workers" type="number" min="1" max="16" value="3"></div>
  <div><label>Max $/task</label><input id="maxcost" type="number" step="0.05" placeholder="none"></div></div>
  <label>Tasks <a href="#" id="allt">all</a> · <a href="#" id="nonet">none</a></label><div class="tasks" id="tasks"></div>
  <button id="go">Start run</button><div class="err" id="err"></div>
 </div>
 <div class="card" style="margin-top:1rem"><h2>Runs</h2><div class="runs" id="runs"><span class="muted">No runs yet.</span></div></div>
</aside>
<main><div class="card" id="main"><h2>Welcome</h2><p class="muted">Start a run on the left (use <code>mock/oracle</code> to try it without an API key),
or pick a previous run to see its leaderboard.</p></div></main>
</div>
<script>
const $=s=>document.querySelector(s), esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ROLE={solo:'#3b6fd8',planner:'#7b4fd6',coder:'#3b6fd8',reviewer:'#d0473a',coach:'#d9a400'};
const OUT={resolved:['Resolved','#2e8b57'],partial_fix:['Partial','#d9a400'],wrong_fix:['Wrong fix','#d0473a'],broke_existing_tests:['Broke tests','#8e3fbf'],no_change:['No change','#9a9a9a'],api_error:['API error','#5b6b7f']};
let current=null, es=null;
async function api(p,o){const r=await fetch(p,o);const j=await r.json();if(!r.ok)throw new Error(j.error||r.statusText);return j}
async function init(){
 const env=await api('/api/env');
 $('#keypill').innerHTML=env.has_key?`<span class="ok">● API key loaded: ${env.providers.join(' + ')}</span>`:'<span class="bad">● no API key (local / mock models only)</span>';
 $('#models').value=env.default_model||'mock/oracle';
 $('#strats').innerHTML=env.strategies.map(s=>`<label><input type="checkbox" value="${s}" ${s==='solo'?'checked':''}>${s}</label>`).join('');
 const tasks=await api('/api/tasks');
 $('#tasks').innerHTML=tasks.map(t=>`<label><input type="checkbox" value="${t.id}" checked><span>${esc(t.id)} <span class="muted">· ${t.difficulty}</span></span></label>`).join('');
 $('#allt').onclick=e=>{e.preventDefault();document.querySelectorAll('#tasks input').forEach(i=>i.checked=true)};
 $('#nonet').onclick=e=>{e.preventDefault();document.querySelectorAll('#tasks input').forEach(i=>i.checked=false)};
 $('#go').onclick=start; loadRuns(); setInterval(loadRuns,5000);
}
async function start(){
 $('#err').textContent='';$('#go').disabled=true;
 try{
  const body={models:$('#models').value,strategies:[...document.querySelectorAll('#strats input:checked')].map(i=>i.value),
   tasks:[...document.querySelectorAll('#tasks input:checked')].map(i=>i.value),attempts:+$('#attempts').value,workers:+$('#workers').value,max_cost:$('#maxcost').value};
  if(!body.tasks.length) throw new Error('Pick at least one task');
  const r=await api('/api/start',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  await loadRuns(); openLive(r.name,r.total);
 }catch(e){$('#err').textContent=e.message}finally{$('#go').disabled=false}
}
async function loadRuns(){
 const runs=await api('/api/runs'); if(!runs.length)return;
 $('#runs').innerHTML=runs.map(r=>{const best=(r.summary||[])[0];
  const info=r.live&&r.status==='running'?`<span class="ok">● live ${r.done}/${r.total}</span>`:best?`best ${best.rate}% · ${esc(best.config)}`:'';
  return `<div class="runitem ${current===r.name?'sel':''}" data-n="${r.name}" data-live="${r.live&&r.status==='running'?1:0}" data-total="${r.total||0}"><b>${esc(r.name)}</b><br><small>${info}</small></div>`}).join('');
 document.querySelectorAll('.runitem').forEach(el=>el.onclick=()=>el.dataset.live==='1'?openLive(el.dataset.n,+el.dataset.total):openRun(el.dataset.n));
}
function board(summary){
 return `<table><tr><th>#</th><th>Agent</th><th class="num">Resolved</th><th>Rate</th><th class="num">Hidden tests</th><th class="num">Self-check</th><th class="num">Avg steps</th><th class="num">Cost</th></tr>`+
 summary.map((s,i)=>`<tr><td>${i+1}</td><td><code>${esc(s.config)}</code></td><td class="num">${s.resolved}/${s.total}</td>
 <td><div class="bar"><i style="width:${s.rate}%"></i></div> <b>${s.rate}%</b></td><td class="num">${s.hidden_test_rate}%</td>
 <td class="num">${s.self_check_precision==null?'-':s.self_check_precision+'%'}</td><td class="num">${s.avg_steps}</td><td class="num">$${s.total_cost.toFixed(4)}</td></tr>`).join('')+`</table>`;
}
async function openRun(name){
 if(es){es.close();es=null} current=name; loadRuns();
 const d=await api('/api/runs/'+encodeURIComponent(name));
 const rows=d.runs.map(r=>{const o=OUT[r.outcome]||[r.outcome,'#777'];return `<tr><td><span class="badge" style="background:${o[1]}">${o[0]}</span></td><td><code>${esc(r.config)}</code></td><td>${esc(r.task)}</td>
  <td class="num">${r.hidden_tests_passed}/${r.hidden_tests_total}</td><td class="num">${r.steps}</td><td class="num">$${r.cost.toFixed(4)}</td><td class="num">${r.seconds}s</td></tr>`}).join('');
 $('#main').innerHTML=`<h2>${esc(name)} <span class="pill">${esc(d.generated||'')}</span> <a style="float:right" target="_blank" href="/runs/${encodeURIComponent(name)}/report.html">Full report with trajectories ↗</a></h2>
  ${board(d.summary)}<h2 style="margin-top:1.4rem">Runs</h2><table><tr><th>Outcome</th><th>Agent</th><th>Task</th><th class="num">Hidden</th><th class="num">Steps</th><th class="num">Cost</th><th class="num">Time</th></tr>${rows}</table>`;
}
function openLive(name,total){
 if(es)es.close(); current=name; loadRuns();
 $('#main').innerHTML=`<h2>${esc(name)} <span class="pill" id="lstat">running</span></h2><div class="muted" id="lcount">0/${total} done</div>
  <div class="progress"><i id="lbar" style="width:0"></i></div><div id="lboard"></div><div class="jobs" id="jobs"></div>`;
 const jobs={}; let done=0; const finished=[];
 es=new EventSource('/api/live/'+encodeURIComponent(name));
 es.onmessage=m=>{const e=JSON.parse(m.data);
  if(e.type&&e.type.startsWith('run_')){$('#lstat').textContent=e.type.slice(4);if(e.error)$('#lstat').textContent+=': '+e.error;es.close();setTimeout(()=>{loadRuns()},500);return}
  let j=jobs[e.job]; if(!j){const el=document.createElement('div');el.className='job';el.innerHTML=`<div class="head"><span>${esc(e.job)}</span><span class="st muted">working…</span></div><div class="feed"></div>`;$('#jobs').prepend(el);j=jobs[e.job]={el,feed:el.querySelector('.feed')}}
  const role=e.role?`<span class="role" style="background:${ROLE[e.role]||'#777'}">${esc(e.role)}</span>`:'';
  let line='';
  if(e.type==='tool') line=`${role}<b>${esc(e.tool)}</b> ${esc(JSON.stringify(e.args).slice(0,140))}\n<span class="muted">→ ${esc((e.output||'').split('\n')[0].slice(0,160))}</span>`;
  else if(e.type==='thought') line=`${role}<i>${esc((e.thought||'').slice(0,240))}</i>`;
  else if(e.type==='review') line=`<span class="role" style="background:#d0473a">review</span><b>${esc(e.verdict)}</b> ${esc((e.feedback||'').slice(0,240))}`;
  else if(e.type==='attempt') line=`<b>— attempt ${e.attempt} —</b>`;
  else if(e.type==='lessons') line=`<span class="role" style="background:#d9a400">coach</span>${esc(e.text.slice(0,300))}`;
  else if(e.type==='error') line=`<span class="bad">${esc(e.message)}</span>`;
  else if(e.type==='done'){done++;const r=e.row,o=OUT[r.outcome]||[r.outcome,'#777'];finished.push(r);
   j.el.querySelector('.st').innerHTML=`<span class="badge" style="background:${o[1]}">${o[0]}</span> ${r.hidden_tests_passed}/${r.hidden_tests_total}`;
   $('#lcount').textContent=`${done}/${total} done`;$('#lbar').style.width=(100*done/Math.max(1,total))+'%';
   const by={};finished.forEach(x=>{(by[x.config]=by[x.config]||[]).push(x)});
   $('#lboard').innerHTML=board(Object.entries(by).map(([c,xs])=>({config:c,resolved:xs.filter(x=>x.resolved).length,total:xs.length,
    rate:Math.round(1000*xs.filter(x=>x.resolved).length/xs.length)/10,hidden_test_rate:Math.round(1000*xs.reduce((a,x)=>a+x.hidden_tests_passed,0)/Math.max(1,xs.reduce((a,x)=>a+x.hidden_tests_total,0)))/10,
    self_check_precision:null,avg_steps:Math.round(10*xs.reduce((a,x)=>a+x.steps,0)/xs.length)/10,total_cost:xs.reduce((a,x)=>a+x.cost,0)})).sort((a,b)=>b.rate-a.rate));
   return}
  if(line){const d=document.createElement('div');d.className='ev';d.innerHTML=line;j.feed.appendChild(d);j.feed.scrollTop=j.feed.scrollHeight}
 };
}
init();
</script></body></html>"""
