#!/usr/bin/env python3
"""서비스 관리 화면(/admin)이 읽는 공개 상태 파일을 만든다 — data/admin/status.json, data/admin/history.json

렛츠 서비스 공통 키트(packages/admin-kit)의 일부. 서비스마다 다른 것은 admin/service.json 한 파일뿐이다.
원칙(RULE #75): 모든 수치는 저장소 안의 실제 파일을 열어 센 실측값이다. 못 읽으면 null/오류로 남기고, 채워 넣지 않는다.
비밀값(키·토큰)과 호스트 경로는 이 파일에 넣지 않는다 — 공개 주소로 그대로 서빙된다.

  python3 scripts/admin_status.py            # 저장소 루트에서
  python3 scripts/admin_status.py --check    # 쓰지 않고 요약만
"""
from __future__ import annotations

import argparse
import csv
import glob
import json
import os
import sqlite3
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CONFIG = ROOT / "admin" / "service.json"
OUT = ROOT / "data" / "admin"
HISTORY_DAYS = 90
SKIP_DIRS = {".git", "node_modules", ".next", "dist", "out", ".venv", "__pycache__"}


def load(path, default=None):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def now_utc():
    return datetime.now(timezone.utc)


def age_hours(ts):
    try:
        moment = datetime.fromisoformat(str(ts).replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return None
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return round((now_utc() - moment).total_seconds() / 3600, 1)


def expand(patterns):
    files = []
    for pattern in patterns:
        files += [Path(p) for p in glob.glob(str(ROOT / pattern), recursive=True) if Path(p).is_file()]
    return sorted(set(files))


def count_records(path: Path, how: str):
    """파일 하나의 '건수'. how: len(최상위 목록 길이·딕셔너리 키 수) | path:a.b(그 위치의 길이/값) | lines | sqlite:t1,t2 | none."""
    if how == "none":
        return None
    suffix = path.suffix.lower()
    if how.startswith("sqlite:") or suffix in (".db", ".sqlite", ".sqlite3"):
        tables = [t for t in how.split(":", 1)[1].split(",") if t] if how.startswith("sqlite:") else []
        con = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        try:
            if not tables:
                tables = [r[0] for r in con.execute("select name from sqlite_master where type='table' and name not like 'sqlite_%'")]
            return sum(con.execute(f'select count(*) from "{t}"').fetchone()[0] for t in tables)
        finally:
            con.close()
    if suffix == ".csv" or how == "csv":
        with path.open(encoding="utf-8", errors="replace", newline="") as fh:
            return max(sum(1 for _ in csv.reader(fh)) - 1, 0)
    if suffix in (".jsonl", ".ndjson") or how == "lines":
        with path.open(encoding="utf-8", errors="replace") as fh:
            return sum(1 for line in fh if line.strip())
    data = json.loads(path.read_text(encoding="utf-8"))
    if how.startswith("path:"):
        total = 0
        for spec in how[5:].split("+"):                  # "path:insider+major_5pct" 는 두 목록 길이의 합
            node = data
            for key in spec.split("."):
                node = node[int(key)] if isinstance(node, list) else node[key]
            total += node if isinstance(node, (int, float)) else len(node)
        return total
    return len(data)


def last_commit(paths):
    try:
        out = subprocess.run(["git", "log", "-1", "--format=%cI", "--", *[str(p.relative_to(ROOT)) for p in paths[:200]]],
                             cwd=ROOT, capture_output=True, text=True, timeout=60).stdout.strip()
        return out or None
    except (OSError, subprocess.SubprocessError, ValueError):
        return None


def in_file_time(files):
    """자료가 스스로 적어 둔 갱신 시각(updated_at 등) 중 가장 최근 것. 캐시로 복원된 파일은 커밋 시각이 없어서 이 값을 쓴다."""
    best = None
    for f in files[:50]:
        if f.suffix.lower() != ".json" or f.stat().st_size > 30_000_000:
            continue
        try:
            data = json.loads(f.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if isinstance(data, dict):
            for key in ("updated_at", "generated_at", "last_updated", "observed_at"):
                v = data.get(key)
                if isinstance(v, str) and len(v) >= 10 and age_hours(v if "T" in v else v[:10] + "T00:00:00+09:00") is not None:
                    iso = v if "T" in v else v[:10] + "T00:00:00+09:00"
                    if best is None or age_hours(iso) < age_hours(best):
                        best = iso
                    break
    return best


def measure_dataset(spec: dict) -> dict:
    files = expand(spec["paths"])
    row = {"id": spec["id"], "label": spec["label"], "paths": ", ".join(spec["paths"]), "files": len(files),
           "bytes": sum(f.stat().st_size for f in files), "records": None, "last_at": None, "age_hours": None,
           "cadence_hours": spec.get("cadence_hours"), "stale": None, "error": None, "group": spec.get("group")}
    if not files:
        return row
    total, opened, failed = 0, 0, 0
    for f in files:
        try:
            n = count_records(f, spec.get("count", "len"))
            opened += 1
            if n is None:                              # count: none — 건수를 세지 않는 자료
                total = None
                break
            total += n
        except Exception as exc:                      # 한 파일이 깨져도 나머지 측정은 계속한다
            failed += 1
            row["error"] = f"{f.name}: {type(exc).__name__}"
    row["records"] = total if opened else None
    if spec.get("declared"):                           # 파일이 스스로 적어 둔 건수(예: total_cases_indexed) — 실제 건수와 비교한다
        for f in files[:1]:
            try:
                d = json.loads(f.read_text(encoding="utf-8")).get(spec["declared"])
                row["declared"] = d if isinstance(d, (int, float)) else None
            except (OSError, ValueError, AttributeError):
                pass
    row["last_at"] = in_file_time(files) or last_commit(files)
    row["age_hours"] = age_hours(row["last_at"])
    cadence = spec.get("cadence_hours")
    if cadence and row["age_hours"] is not None:
        row["stale"] = "high" if row["age_hours"] > cadence * 4 else ("medium" if row["age_hours"] > cadence * 1.5 else None)
    return row


def dir_bytes(path: Path) -> int:
    total = 0
    for dirpath, dirnames, filenames in os.walk(path):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for name in filenames:
            try:
                total += (Path(dirpath) / name).stat().st_size
            except OSError:
                pass
    return total


def coverage_for(spec: dict):
    """coverage: [{"label","path","field","note","warn_below"}] — JSON 목록 자료에서 field 가 비어 있지 않은 비율."""
    out = []
    for c in spec:
        files = expand([c["path"]])
        total = filled = 0
        for f in files:
            try:
                data = json.loads(f.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            rows = data if isinstance(data, list) else (data.get(c["rows"]) if c.get("rows") and isinstance(data, dict) else list(data.values()) if isinstance(data, dict) else [])
            for r in rows:
                if isinstance(r, dict):
                    total += 1
                    v = r.get(c["field"])
                    filled += 1 if v not in (None, "", [], {}) else 0
        out.append({"label": c["label"], "note": c.get("note", ""), "ratio": round(filled / total, 4) if total else None,
                    "warn_below": c.get("warn_below"), "rows": total})
    return out


def build(cfg: dict):
    repo, site = cfg["repo"], cfg["site"].rstrip("/") + "/"
    hub_site = "https://pyw31337.github.io/lets/"
    specs = []
    for d in cfg.get("datasets", []):
        if d.get("per_file"):                          # 패턴에 걸린 파일마다 한 줄씩(비어 있는 파일을 하나하나 찾아내기 위함)
            for f in expand(d["paths"]):
                specs.append({**d, "per_file": False, "group": d["id"], "id": d["id"] + "-" + f.stem, "label": f"{d['label']} · {f.name}", "paths": [str(f.relative_to(ROOT))]})
        else:
            specs.append(d)
    cfg = {**cfg, "datasets": specs}
    datasets = [measure_dataset(d) for d in specs]
    obs = load(ROOT / cfg.get("obs", "data/observability/latest.json"), None)
    stages = (obs or {}).get("stages") or {}
    collect_stage = stages.get("collect") or {}
    last_success = collect_stage.get("last_success_at") or (obs or {}).get("observed_at")
    actions = f"https://github.com/{repo}/actions"

    issues, checks = [], []
    add = lambda sev, key, title, detail, count=None, url=None, label=None: issues.append(
        {"severity": sev, "key": key, "title": title, "detail": detail, "count": count,
         "action": {"label": label, "url": url} if url else None})
    grouped_empty = {}
    for d in datasets:
        if d["error"] and not d["records"]:
            add("high", f"read-{d['id']}", f"{d['label']} 자료를 읽지 못했어요", d["error"])
        if d["files"] == 0:
            add("medium", f"missing-{d['id']}", f"{d['label']} 자료 파일이 없어요", f"경로: {d['paths']}")
        elif d["records"] == 0 and d.get("group"):
            grouped_empty.setdefault(d["group"], []).append(d["label"].split(" · ")[-1])
        elif d["records"] == 0:
            add("high", f"empty-{d['id']}", f"{d['label']} 자료가 비어 있어요", f"{d['files']}개 파일을 열었지만 건수가 0이에요.")
        if d.get("declared") and isinstance(d["records"], int) and d["declared"] > max(d["records"], 1) * 2:
            add("high", f"declared-{d['id']}", f"{d['label']}: 적어 둔 건수와 실제 건수가 크게 달라요",
                f"파일에는 {int(d['declared']):,}건이라고 적혀 있지만 실제로 열어 센 건수는 {d['records']:,}건이에요. 실제 수집 건수만 표기해야 해요(RULE #75).", d["records"])
        if d["stale"]:
            add("high" if d["stale"] == "high" else "medium", f"stale-{d['id']}", f"{d['label']} 갱신이 늦어요",
                f"마지막 커밋 {d['age_hours']:.0f}시간 전 (기대 주기 {d['cadence_hours']}시간)", None, actions, "실행 기록 보기")
        checks.append({"id": d["id"], "label": f"{d['label']} — 열림·건수", "ok": bool(d["files"]) and not d["error"] and d["records"] != 0,
                       "detail": (f"{d['records']:,}건" if isinstance(d["records"], int) else "건수 측정 안 함") + f" · {d['files']}개 파일"})
        if d["cadence_hours"]:
            checks.append({"id": d["id"] + "-fresh", "label": f"{d['label']} — 갱신 주기 {d['cadence_hours']}시간", "ok": not d["stale"] and d["age_hours"] is not None,
                           "detail": f"마지막 커밋 {d['age_hours']:.0f}시간 전" if d["age_hours"] is not None else "커밋 기록 없음(얕은 복제일 수 있어요)"})
    for group, names in grouped_empty.items():
        add("medium", f"empty-group-{group}", f"비어 있는 자료 파일이 {len(names)}개 있어요", ", ".join(names[:12]) + (" 외" if len(names) > 12 else "") + " — 의도한 빈 파일이 아니라면 수집·병합이 빠진 거예요.", len(names))
    if obs is not None:
        if collect_stage.get("status") not in (None, "success", "observed"):
            add("high", "collect-stage", "수집 단계가 정상이 아니에요", f"마지막 수집 상태: {collect_stage.get('status')}", None, actions, "실행 기록 보기")
        age = age_hours((obs or {}).get("observed_at"))
        if age is not None and age > 36:
            add("medium", "obs-stale", "관측 원장이 36시간 넘게 갱신되지 않았어요", f"마지막 관측 {age:.0f}시간 전", None, actions, "실행 기록 보기")
        checks.append({"id": "obs", "label": "관측 원장(허브가 읽는 파일) 형식", "ok": (obs or {}).get("schema") == "lets_observability_v1" and bool((obs or {}).get("run_id")),
                       "detail": f"schema={(obs or {}).get('schema')} · run_id={(obs or {}).get('run_id') or '없음'}"})
    else:
        add("low", "obs-missing", "허브가 읽는 관측 원장이 아직 없어요", "data/observability/latest.json 이 없으면 허브가 이 서비스를 ‘미확인’으로 봐요. 수집 워크플로가 이 파일을 쓰도록 연결이 필요해요.",
            None, f"https://github.com/{repo}/blob/main/docs", "연결 방법")
        checks.append({"id": "obs", "label": "관측 원장(허브가 읽는 파일)", "ok": False, "detail": "파일 없음"})

    limit = int(cfg.get("storage", {}).get("limit_bytes", 1_000_000_000))
    groups = {}
    for g in cfg.get("storage", {}).get("groups", []):
        groups[g["label"]] = sum(f.stat().st_size for f in expand(g["paths"]))
    total_bytes = dir_bytes(ROOT)
    groups["기타"] = max(total_bytes - sum(groups.values()), 0)
    if total_bytes > 0.8 * limit:
        add("high" if total_bytes > 0.95 * limit else "medium", "repo-size", "저장소 용량이 권장 한도에 가까워요", f"{total_bytes / 1e6:.0f}MB / {limit / 1e6:.0f}MB")

    sev = {"high": 0, "medium": 0, "low": 0}
    for i in issues:
        sev[i["severity"]] += 1
    issues.sort(key=lambda i: ["high", "medium", "low"].index(i["severity"]))
    kpis = []
    for d in datasets:
        spec = next(s for s in cfg["datasets"] if s["id"] == d["id"])
        if spec.get("kpi") and isinstance(d["records"], int):
            kpis.append({"key": d["id"], "label": spec.get("kpi_label") or d["label"], "value": d["records"], "unit": spec.get("unit"), "note": spec.get("note")})
    for extra in cfg.get("kpis", []):                    # 관측 원장 counts 에서 가져오는 값: {"key","label","from":"counts.vote_rows"}
        cur = obs or {}
        for part in extra["from"].split("."):
            cur = cur.get(part) if isinstance(cur, dict) else None
        if isinstance(cur, (int, float)):
            kpis.append({"key": extra["key"], "label": extra["label"], "value": cur, "unit": extra.get("unit"), "note": extra.get("note")})
    commit = os.environ.get("GITHUB_SHA") or (subprocess.run(["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True, text=True).stdout.strip() or "local")
    moment = now_utc().isoformat(timespec="seconds")
    status = {
        "schema": "lets_service_admin_status_v1", "service_id": cfg["id"], "service_name": cfg["name"], "repo": repo,
        "generated_at": moment, "build": {"id": commit[:12], "built_at": moment},
        "overall": {"level": "ok" if not (sev["high"] or sev["medium"]) else "attn", **sev},
        "kpis": kpis, "datasets": datasets, "checks": checks, "coverage": coverage_for(cfg.get("coverage", [])),
        "pipeline": {"stages": stages, "last_success_at": last_success, "age_hours": age_hours(last_success),
                     "observed_at": (obs or {}).get("observed_at"), "run_id": (obs or {}).get("run_id"), "counts": (obs or {}).get("counts")},
        "workflow_filter": cfg.get("workflow_filter"),
        "issues": issues, "storage": {"bytes": total_bytes, "limit_bytes": limit, "breakdown": groups},
        "links": {"site": site, "repo": f"https://github.com/{repo}", "actions": actions, "issues": f"https://github.com/{repo}/issues",
                  "pulls": f"https://github.com/{repo}/pulls", "pages_settings": f"https://github.com/{repo}/settings/pages", **cfg.get("links", {})},
        "feeds": cfg.get("feeds", []),
        "hub": {"observability_url": site + "data/observability/latest.json", "status_url": site + "data/admin/status.json",
                "admin_url": site + "admin/", "hub_url": hub_site},
    }
    point = {"date": now_utc().strftime("%Y-%m-%d"), "built_at": moment, "bytes": total_bytes, "kpis": {k["key"]: k["value"] for k in kpis}}
    previous = (load(OUT / "history.json", {}) or {}).get("points", [])
    if not previous and os.environ.get("ADMIN_HISTORY_FETCH", "1") == "1":     # 저장소에 기록이 없으면 직전에 배포된 같은 파일에서 이어 쌓는다
        try:
            from urllib.request import Request, urlopen
            with urlopen(Request(site + "data/admin/history.json", headers={"User-Agent": "LetsAdminStatus/1.0"}), timeout=10) as resp:
                previous = json.loads(resp.read()).get("points", [])
        except Exception:
            previous = []
    points = [p for p in previous if isinstance(p, dict) and p.get("date") and p["date"] != point["date"]] + [point]
    cutoff = (now_utc() - timedelta(days=HISTORY_DAYS)).strftime("%Y-%m-%d")
    history = {"schema": "lets_service_admin_history_v1", "points": [p for p in points if p["date"] >= cutoff]}
    return status, history


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args(argv)
    cfg = load(CONFIG)
    if not cfg:
        print("admin/service.json 을 읽지 못했습니다")
        return 1
    status, history = build(cfg)
    o = status["overall"]
    print(f"{status['service_name']} 관리 상태: {o['level']} (높음 {o['high']} · 보통 {o['medium']} · 낮음 {o['low']}) · 자료 {len(status['datasets'])}개 · KPI {len(status['kpis'])}개")
    for d in status["datasets"]:
        print(f"  - {d['label']}: {d['files']}개 파일 · {d['records'] if d['records'] is not None else '건수 미측정'} · {d['bytes']:,}B · {d['last_at'] or '커밋 시각 없음'}")
    if args.check:
        return 0
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "status.json").write_text(json.dumps(status, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    (OUT / "history.json").write_text(json.dumps(history, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
