/* 렛츠 서비스 공통 관리 대시보드 — 읽기 전용. 구조는 렛츠아트·렛츠피플 관리 화면과 같다(개요·수집 파이프라인·배포·데이터 품질·저장소·연동).
 * 데이터: ../data/admin/status.json · history.json (scripts/admin_status.py 가 만든 실측 파일), ../data/observability/latest.json(있으면),
 *         GitHub 공개 API(실행 기록·열린 이슈, 인증 없음), 렛츠허브 live_operations.json(공개 파일)
 * 비밀값·토큰·비공개 자료는 이 화면에 없다. 서비스마다 다른 것은 status.json 안의 kpis·datasets·checks 뿐이다. */
(function () {
  "use strict";
  const HUB_RAW = "https://raw.githubusercontent.com/pyw31337/lets/main/data/live_operations.json";
  const $ = (s, r) => (r || document).querySelector(s);
  const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (v) => (v == null ? "—" : Number(v).toLocaleString("ko-KR"));
  const pct = (v, d) => (v == null ? "—" : (100 * v).toFixed(d == null ? (v < 0.1 && v > 0 ? 1 : 0) : d) + "%");
  const kst = (iso, short) => {
    const d = new Date(iso);
    if (!iso || isNaN(d)) return "—";
    return d.toLocaleString("ko-KR", short ? { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }
      : { timeZone: "Asia/Seoul", year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }) + (short ? "" : " (한국 시간)");
  };
  const ago = (iso) => {
    const d = new Date(iso);
    if (!iso || isNaN(d)) return "—";
    const m = Math.round((Date.now() - d) / 60000);
    if (m < 1) return "방금";
    if (m < 60) return m + "분 전";
    if (m < 2880) return Math.round(m / 60) + "시간 전";
    return Math.round(m / 1440) + "일 전";
  };
  const bytes = (b) => {
    if (b == null) return "—";
    const u = ["B", "KB", "MB", "GB", "TB"];
    let i = 0;
    while (b >= 1000 && i < 4) { b /= 1000; i++; }
    return (i > 1 ? b.toFixed(1) : Math.round(b)) + " " + u[i];
  };
  const base = new URL("../", location.href).href;
  let S = null, H = [], OBS = null, HUB = null, KEY = "svc";
  const GH = {};

  const getJSON = (url, opt) => fetch(url, opt || { cache: "no-cache" }).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
  function cached(key, ttlMs, loader) {
    try { const c = JSON.parse(sessionStorage.getItem(key) || "null"); if (c && Date.now() - c.t < ttlMs) return Promise.resolve(c.v); } catch (e) { /* 저장소를 못 쓰면 새로 받는다 */ }
    return loader().then((v) => { try { sessionStorage.setItem(key, JSON.stringify({ t: Date.now(), v })); } catch (e) { /* 용량 초과 무시 */ } return v; });
  }
  function loadAll(force) {
    if (force) ["gh_runs", "gh_issues", "hub"].forEach((k) => sessionStorage.removeItem(KEY + "_" + k));
    const gh = { headers: { Accept: "application/vnd.github+json" } };
    return getJSON(base + "data/admin/status.json").then((v) => { S = v; KEY = "lets_" + (v.service_id || "svc"); return Promise.all([
      getJSON(base + "data/admin/history.json").then((x) => { H = x.points || []; }).catch(() => { H = []; }),
      getJSON(base + "data/observability/latest.json").then((x) => { OBS = x; }).catch(() => { OBS = null; }),
      cached(KEY + "_gh_runs", 300000, () => getJSON("https://api.github.com/repos/" + S.repo + "/actions/runs?per_page=30", gh))
        .then((x) => { GH.runs = x.workflow_runs || []; }).catch(() => { GH.runs = null; }),
      cached(KEY + "_gh_issues", 300000, () => getJSON("https://api.github.com/repos/" + S.repo + "/issues?state=open&per_page=30", gh))
        .then((x) => { GH.issues = x.filter((i) => !i.pull_request); }).catch(() => { GH.issues = null; }),
      cached(KEY + "_hub", 300000, () => getJSON(HUB_RAW)).then((x) => { HUB = x; }).catch(() => { HUB = null; })
    ]); });
  }

  /* ---------------- 공통 조각 */
  const head = (ey, title, sub) => '<div class="ph"><p class="ey">' + esc(ey) + "</p><h1>" + esc(title) + "</h1>" + (sub ? "<p>" + sub + "</p>" : "") + "</div>";
  const dot = (cls) => '<span class="dot ' + cls + '"></span>';
  const stCls = (s) => (s === "success" ? "ok" : (s === "partial" || s === "degraded" || s === "observed" || s === "recorded" ? "warn" : (!s || s === "not_started" || s === "manual" || s === "unknown" || s === "pending_pages_deployment" ? "" : "bad")));
  const stWord = { success: "정상", partial: "일부 실패", failed: "실패", failure: "실패", not_started: "시작 전", manual: "수동 입력", unknown: "미확인", degraded: "주의", observed: "관측", recorded: "기록", artifact_built: "빌드 완료", pending_pages_deployment: "배포 대기" };
  /* ---------- 누적 데이터 데일리 차트 (LDS §20 공통 규칙) ----------
   * 누적 값만 숫자로 두지 않고, KST 날짜별 추이선과 일일 증가량 막대를 함께 그린다.
   * 원천: data/admin/history.json (빌드마다 한 점, 시각은 built_at UTC) → KST 날짜로 묶는다.
   * 같은 KST 날짜에 여러 빌드가 있으면 그날 마지막 빌드 값을 쓴다. 값이 없는 날은 만들지 않는다. */
  const DAY = 86400000;
  function kstDay(iso) {
    if (!iso) return null;
    const t = new Date(iso);
    if (isNaN(t.getTime())) return null;
    return new Date(t.getTime() + 9 * 3600000).toISOString().slice(0, 10);
  }
  function seriesOf(key) {
    const byDay = {};
    (H || []).forEach((p) => {
      const v = p.kpis ? p.kpis[key] : null;
      const day = kstDay(p.built_at) || p.date;
      if (day && typeof v === "number") byDay[day] = v;
    });
    const days = Object.keys(byDay).sort();
    return days.map((day, i) => ({
      date: day,
      count: byDay[day],
      delta: i ? byDay[day] - byDay[days[i - 1]] : null,
      gap_days: i ? Math.max(1, Math.round((new Date(day) - new Date(days[i - 1])) / DAY)) : null,
    }));
  }
  function delta(cur, key) {
    if (cur == null) return '<span class="flat">값 없음</span>';
    const pts = seriesOf(key);
    if (pts.length < 1) return '<span class="flat">추이 쌓는 중</span>';
    const today = kstDay(new Date().toISOString());
    const last = pts[pts.length - 1];
    const prev = last.date === today && pts.length > 1 ? pts[pts.length - 2] : (last.date === today ? null : last);
    if (!prev) return '<span class="flat">비교 대기</span>';
    const d = cur - prev.count;
    const gap = Math.round((new Date(today) - new Date(prev.date)) / DAY);
    const word = gap === 1 ? "전일 대비" : "직전 관측(" + prev.date.slice(5).replace("-", ".") + ") 대비";
    if (!d) return '<span class="flat">0 · ' + word + "</span>";
    return '<b class="' + (d > 0 ? "up" : "down") + '">' + (d > 0 ? "+" : "") + num(d) + "</b> " + word;
  }
  const fmtDay = (day) => String(day || "").slice(5).replace("-", ".");
  function chart(get, label) {
    const pts = seriesOfPoints(get);
    if (pts.length < 2) return '<p class="empty">추이를 쌓는 중이에요. 하루 더 쌓이면 일자별 차트가 그려집니다.</p>';
    const unit = "건";
    const W = 640, Hh = 200, padL = 8, padR = 8, padT = 12;
    const lineBottom = Math.round(Hh * 0.58), negMax = 14, barZero = Hh - 22 - negMax, barTop = lineBottom + 8;
    const slot = (W - padL - padR) / pts.length, barW = Math.max(3, Math.min(26, slot * 0.62));
    const counts = pts.map((p) => p.count);
    let lo = Math.min.apply(null, counts), hi = Math.max.apply(null, counts);
    if (hi === lo) { lo -= 1; hi += 1; }   // 변동이 없는 구간은 선을 가운데에 둔다
    const ds = pts.map((p) => p.delta).filter((d) => typeof d === "number");
    const up = Math.max.apply(null, ds.filter((d) => d > 0).concat([0]));
    const down = Math.max.apply(null, ds.filter((d) => d < 0).map(Math.abs).concat([0]));
    const xAt = (i) => padL + slot * i + slot / 2;
    const yC = (v) => padT + (1 - (v - lo) / (hi - lo)) * (lineBottom - padT);
    const yD = (d) => (d == null ? barZero : d >= 0 ? barZero - Math.max(d === 0 ? 1.6 : 2, (d / Math.max(1, up)) * (barZero - barTop - 2)) : barZero + Math.max(2, (Math.abs(d) / Math.max(1, down)) * negMax));
    const line = pts.map((p, i) => (i ? "L" : "M") + xAt(i).toFixed(1) + " " + yC(p.count).toFixed(1)).join(" ");
    const area = line + " L" + xAt(pts.length - 1).toFixed(1) + " " + lineBottom + " L" + xAt(0).toFixed(1) + " " + lineBottom + " Z";
    const bars = pts.map((p, i) => {
      const d = typeof p.delta === "number" ? p.delta : null, y = yD(d), h = Math.abs(y - barZero);
      const fill = d == null || d === 0 ? "#d7dce5" : d > 0 ? "#1d4ed8" : "#c02626";
      return '<rect class="dc-bar" data-date="' + esc(p.date) + '" data-count="' + p.count + '" data-delta="' + (d == null ? "" : d) + '" x="' + (xAt(i) - barW / 2).toFixed(1) + '" y="' + Math.min(y, barZero).toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + h.toFixed(1) + '" rx="2" fill="' + fill + '"><title>' + esc(p.date + " · " + num(p.count) + unit + (d == null ? "" : " · " + (d > 0 ? "+" : "") + num(d) + unit)) + "</title></rect>";
    }).join("");
    const dots = pts.map((p, i) => '<circle class="dc-bar" data-date="' + esc(p.date) + '" data-count="' + p.count + '" data-delta="' + (typeof p.delta === "number" ? p.delta : "") + '" cx="' + xAt(i).toFixed(1) + '" cy="' + yC(p.count).toFixed(1) + '" r="' + (i === pts.length - 1 ? 4 : 2.6) + '" fill="' + (i === pts.length - 1 ? "#1d4ed8" : "#fff") + '" stroke="#1d4ed8" stroke-width="1.8"></circle>').join("");
    const first = pts[0], last = pts[pts.length - 1], ld = typeof last.delta === "number" ? last.delta : null;
    const word = ld == null ? "비교 없음" : (ld > 0 ? "+" : "") + num(ld) + unit + " " + (((last.gap_days || 1) === 1) ? "전일 대비" : "직전 " + fmtDay(pts[pts.length - 2].date) + " 대비");
    const cls = ld == null ? "flat" : ld > 0 ? "up" : ld < 0 ? "down" : "flat";
    return '<div class="dchart" data-unit="' + unit + '">'
      + '<div class="dchart-head' + (label ? "" : " no-title") + '">' + (label ? '<span class="dchart-title">' + esc(label) + '</span>' : "") + '<span class="dchart-now tnum">' + num(last.count) + unit + ' <b class="dchart-delta ' + cls + '">' + esc(word) + '</b></span></div>'
      + '<svg viewBox="0 0 ' + W + " " + Hh + '" role="img" aria-label="' + esc(label + " 일자별 추이. " + first.date + " " + num(first.count) + unit + " → " + last.date + " " + num(last.count) + unit) + '">'
      + [0, 1, 2].map((g) => '<line x1="' + padL + '" y1="' + (padT + (lineBottom - padT) * g / 2).toFixed(1) + '" x2="' + (W - padR) + '" y2="' + (padT + (lineBottom - padT) * g / 2).toFixed(1) + '" stroke="#eef0f4"/>').join("")
      + '<path d="' + area + '" fill="rgba(29,78,216,.08)"/>'
      + '<path d="' + line + '" fill="none" stroke="#1d4ed8" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>'
      + '<line x1="' + padL + '" y1="' + barZero + '" x2="' + (W - padR) + '" y2="' + barZero + '" stroke="#e5e7ec"/>'
      + '<line x1="' + padL + '" y1="' + (barTop - 4) + '" x2="' + (W - padR) + '" y2="' + (barTop - 4) + '" stroke="#e5e7ec" stroke-dasharray="3 4"/>'
      + dots + bars
      + '<text x="' + padL + '" y="' + (Hh - 4) + '">' + esc(first.date) + '</text>'
      + '<text x="' + (W - padR) + '" y="' + (Hh - 4) + '" text-anchor="end">' + esc(last.date) + '</text>'
      + '<text x="' + padL + '" y="' + (barTop + 8) + '" style="font-size:10.5px">일일 증가량</text>'
      + '</svg>'
      + '<div class="dchart-read tnum">' + esc(last.date + " · " + num(last.count) + unit + (ld == null ? "" : " · " + (ld > 0 ? "+" : "") + num(ld) + unit)) + '</div>'
      + "</div>";
  }
  function seriesOfPoints(get) {
    const byDay = {};
    (H || []).forEach((p) => {
      const v = get(p);
      const day = kstDay(p.built_at) || p.date;
      if (day && typeof v === "number") byDay[day] = v;
    });
    const days = Object.keys(byDay).sort();
    return days.map((day, i) => ({
      date: day,
      count: byDay[day],
      delta: i ? byDay[day] - byDay[days[i - 1]] : null,
      gap_days: i ? Math.max(1, Math.round((new Date(day) - new Date(days[i - 1])) / DAY)) : null,
    }));
  }
  const kpi = (k) => '<div class="kpi"><div class="l">' + esc(k.label) + '</div><div class="v">' + num(k.value) + (k.unit ? '<small style="font-size:16px;margin-left:4px">' + esc(k.unit) + "</small>" : "") + '</div><div class="d">' + (k.note ? esc(k.note) + " · " : "") + delta(k.value, k.key) + "</div></div>";
  function issueRow(i) {
    return '<div class="issue"><span class="sev ' + i.severity + '">' + { high: "높음", medium: "보통", low: "낮음" }[i.severity] + "</span><div><h4>" + esc(i.title) + "</h4><p>" + esc(i.detail) + "</p>"
      + (i.action ? '<a class="act" target="_blank" rel="noopener" href="' + esc(i.action.url) + '">' + esc(i.action.label) + " →</a>" : "") + "</div>"
      + '<div class="cnt">' + (i.count != null ? num(i.count) + "<small>건</small>" : "") + "</div></div>";
  }
  function runRow(r) {
    const run = r.status !== "completed", ok = r.conclusion === "success";
    const cls = run ? "live" : (ok ? "ok" : (r.conclusion === "cancelled" || r.conclusion === "skipped" ? "" : "bad"));
    const word = run ? "진행 중" : ({ success: "성공", failure: "실패", cancelled: "취소", skipped: "건너뜀", timed_out: "시간 초과" }[r.conclusion] || r.conclusion);
    const dur = (!run && r.run_started_at) ? Math.max(1, Math.round((new Date(r.updated_at) - new Date(r.run_started_at)) / 1000)) : null;
    const msg = ((r.head_commit && r.head_commit.message) || "").split("\n")[0];
    const ev = { schedule: "예약 실행", workflow_dispatch: "수동 실행", push: "푸시", workflow_run: "연쇄 실행", pull_request: "PR 검증" }[r.event] || r.event;
    return '<div class="run"><div>' + dot(cls) + '</div><div><h4><a href="' + esc(r.html_url) + '" target="_blank" rel="noopener">' + esc(r.name) + '</a> <span class="t-' + (cls === "ok" ? "ok" : cls === "bad" ? "bad" : "mute") + '" style="font-size:13px;font-weight:700">' + esc(word) + "</span></h4>"
      + "<p>" + esc(msg || r.display_title || "") + " · " + esc(ev) + "</p></div>"
      + '<div class="when"><b>' + esc(ago(r.created_at)) + "</b>" + esc(kst(r.created_at, true)) + (dur ? " · " + (dur >= 60 ? Math.floor(dur / 60) + "분 " + (dur % 60) + "초" : dur + "초") : "") + "</div></div>";
  }
  const card = (t, sub, body) => '<div class="card"><h2 style="font-size:20px;font-weight:800;letter-spacing:-.04em;margin-bottom:6px">' + esc(t) + "</h2>" + (sub ? '<p style="font-size:14px;color:var(--mute);margin-bottom:12px">' + sub + "</p>" : "") + body + "</div>";
  const dsState = (d) => (d.error ? ["bad", "읽지 못함"] : d.records === 0 && d.files ? ["bad", "비어 있음"] : d.stale === "high" ? ["bad", "오래됨"] : d.stale ? ["warn", "갱신 늦음"] : d.files ? ["ok", "정상"] : ["", "파일 없음"]);

  /* 누적 데이터 증가 — KPI 중 이력이 2일 이상 쌓인 값을 일자별 차트로 (§20) */
  function dailySection() {
    const rows = (S.kpis || []).filter((k) => typeof k.value === "number" && seriesOf(k.key).length >= 2).slice(0, 4);
    if (!rows.length) return "";
    return '<section class="sec"><h2>누적 데이터 증가</h2>'
      + '<p class="sub">KST 날짜별 누적 값과 그날 늘어난 양(막대)이에요. 값이 없는 날은 비워 두고 선을 잇습니다. 막대나 점을 누르면 그날 값이 보여요.</p>'
      + '<div class="grid g2">' + rows.map((k) => card(k.label, (k.unit ? k.unit + " 단위" : "누적") + " · KST 날짜별 누적 값과 일일 증가량", chart((p) => (p.kpis ? p.kpis[k.key] : null), ""))).join("") + "</div></section>";
  }

  /* ---------------- 화면 */
  const V = {};
  V.overview = function () {
    const o = S.overall, lead = o.level === "ok" ? "모든 점검 항목이 정상이에요" : "확인할 항목이 " + (o.high + o.medium + o.low) + "건 있어요";
    const wfRe = S.workflow_filter ? new RegExp(S.workflow_filter) : null;
    const lastRun = GH.runs && GH.runs.filter((x) => !wfRe || wfRe.test(x.name))[0];
    const iss = S.issues.slice(0, 4).map(issueRow).join("") || '<p class="empty">지금은 확인할 항목이 없어요.</p>';
    const ds = (S.datasets || []).slice(0, 6).map((d) => { const st = dsState(d); return '<div style="padding:12px 0;border-top:1px solid var(--line);font-size:14px">' + dot(st[0]) + "<b>" + esc(d.label) + '</b><span style="color:var(--mute)"> · ' + (d.records != null ? num(d.records) + "건 · " : "") + esc(d.last_at ? ago(d.last_at) + " 갱신" : "갱신 시각 기록 없음") + "</span></div>"; }).join("");
    return head("개요", S.service_name + " 운영 현황", "마지막 빌드 " + esc(kst(S.build.built_at)) + " · " + esc(ago(S.build.built_at)))
      + '<section class="banner ' + (o.level === "ok" ? "" : "attn") + '"><div><div class="k">' + dot(o.level === "ok" ? "ok" : "warn") + (o.level === "ok" ? "정상 운영" : "확인 필요") + "</div><h2>" + esc(lead) + "</h2><p>"
      + (lastRun ? "마지막 실행 " + esc(lastRun.name) + " · " + esc(ago(lastRun.created_at)) + " · " + esc(lastRun.conclusion === "success" ? "성공" : lastRun.conclusion || "진행 중") : "수집 실행 기록은 ‘배포·빌드’ 화면에서 봐요") + "</p></div>"
      + '<div class="pills">' + (o.high ? '<span class="pill">높음 ' + o.high + "</span>" : "") + (o.medium ? '<span class="pill">보통 ' + o.medium + "</span>" : "") + (o.low ? '<span class="pill">낮음 ' + o.low + "</span>" : "") + "</div></section>"
      + '<section class="sec"><div class="grid g4">' + (S.kpis || []).slice(0, 8).map(kpi).join("") + "</div></section>"
      + dailySection()
      + '<section class="sec"><h2>먼저 볼 항목</h2><div class="card" style="margin-top:14px">' + iss + "</div>" + (S.issues.length > 4 ? '<p style="margin-top:12px"><a class="link" href="#/quality">전체 ' + S.issues.length + "건 보기 →</a></p>" : "") + "</section>"
      + '<section class="sec"><div class="cols">' + card("자료 갱신 상태", "원본 자료별 마지막 갱신", ds || '<p class="empty">등록된 자료가 없어요.</p>')
      + card("최근 실행", "GitHub Actions", GH.runs ? GH.runs.slice(0, 4).map((r2) => '<div style="padding:12px 0;border-top:1px solid var(--line);font-size:14px">' + dot(r2.status !== "completed" ? "live" : r2.conclusion === "success" ? "ok" : "bad") + "<b>" + esc(r2.name) + '</b><span style="color:var(--mute)"> · ' + esc(ago(r2.created_at)) + "</span></div>").join("") + '<p style="margin-top:12px"><a class="link" href="#/deploy">전체 보기 →</a></p>' : '<p class="empty">GitHub 기록을 불러오지 못했어요.</p>') + "</div></section>";
  };

  V.pipeline = function () {
    const pl = S.pipeline || {}, st = pl.stages || {}, names = { collect: "수집", analyze: "분석", quality: "품질", publish: "배포" };
    const info = {
      collect: (s) => (s.ok != null ? num(s.ok) + "건 확인" : s.detail || ""), analyze: (s) => (s.ok != null ? "누적 " + num(s.ok) + "건 분석" : s.detail || ""),
      quality: (s) => (s.checked ? esc(s.checked) + " " + num(s.checked_count) + "건" : s.detail || ""), publish: (s) => (s.built_at ? kst(s.built_at, true) : s.note || "")
    };
    const flow = ["collect", "analyze", "quality", "publish"].map((k, i) => {
      const s = st[k] || {};
      return '<div class="st"><div class="n">단계 ' + (i + 1) + "</div><h4>" + dot(stCls(s.status)) + names[k] + "</h4><p>" + esc(stWord[s.status] || s.status || "연결 대기") + " · " + esc((info[k] || (() => ""))(s)) + "</p></div>";
    }).join("");
    const rows = (S.datasets || []).map((d) => { const s = dsState(d); return "<tr><td><b>" + esc(d.label) + "</b><small>" + esc(d.paths) + '</small></td><td class="num">' + num(d.files) + '</td><td class="num">' + num(d.records) + '</td><td class="num">' + bytes(d.bytes) + "</td><td>" + esc(d.last_at ? ago(d.last_at) : "—") + "<small>" + esc(d.last_at ? kst(d.last_at, true) : "기록 없음") + "</small></td><td>" + dot(s[0]) + esc(s[1]) + "</td></tr>"; }).join("");
    const wfRe = S.workflow_filter ? new RegExp(S.workflow_filter) : null;
    const ingest = (GH.runs || []).filter((r) => !wfRe || wfRe.test(r.name)).slice(0, 6).map(runRow).join("");
    return head("수집 파이프라인", "수집 단계와 자료 현황", pl.last_success_at ? "마지막 성공 " + esc(kst(pl.last_success_at)) + (pl.age_hours != null ? " · " + Math.round(pl.age_hours) + "시간 전" : "") : "관측 원장(data/observability/latest.json) 기록이 아직 없어요")
      + '<div class="card flush"><div class="flow">' + flow + "</div></div>"
      + '<section class="sec"><h2>자료별 실측</h2><p class="sub">저장소에 들어 있는 원본 자료를 빌드가 직접 열어 센 값이에요. 갱신 시각은 마지막 커밋 시각이에요.</p><div class="card flush scroll"><table class="tbl"><thead><tr><th>자료</th><th class="num">파일</th><th class="num">건수</th><th class="num">용량</th><th>마지막 갱신</th><th>상태</th></tr></thead><tbody>' + (rows || '<tr><td colspan="6" class="t-mute">등록된 자료가 없어요</td></tr>') + "</tbody></table></div></section>"
      + '<section class="sec"><h2>최근 수집 실행</h2><div class="card flush" style="margin-top:14px">' + (ingest || '<p class="empty" style="padding:24px">기록이 없어요.</p>') + "</div></section>";
  };

  V.deploy = function () {
    const wf = {}, list = GH.runs || [];
    list.forEach((r) => { wf[r.name] = (wf[r.name] || 0) + 1; });
    const filter = sessionStorage.getItem(KEY + "_wf") || "";
    const chips = '<button class="chip ' + (!filter ? "on" : "") + '" data-wf="">전체 ' + list.length + "</button>" + Object.keys(wf).map((k) => '<button class="chip ' + (filter === k ? "on" : "") + '" data-wf="' + esc(k) + '">' + esc(k) + " " + wf[k] + "</button>").join("");
    const rows = list.filter((r) => !filter || r.name === filter).slice(0, 20).map(runRow).join("");
    const fails = list.filter((r) => r.conclusion === "failure").length;
    const issues = (GH.issues || []).slice(0, 6).map((i) => '<div class="run"><div>' + dot("warn") + '</div><div><h4><a target="_blank" rel="noopener" href="' + esc(i.html_url) + '">#' + i.number + " " + esc(i.title) + "</a></h4><p>" + esc((i.labels || []).map((l) => l.name).join(", ")) + '</p></div><div class="when"><b>' + esc(ago(i.updated_at)) + "</b>" + esc(kst(i.updated_at, true)) + "</div></div>").join("");
    return head("배포·빌드", "실행 기록", GH.runs ? "최근 " + list.length + "건 중 실패 " + fails + "건 · 빌드 " + esc(S.build.id || "—") : "GitHub 공개 API를 불러오지 못했어요 (시간당 호출 한도일 수 있어요).")
      + '<div class="chips" id="wfChips">' + chips + '</div><div class="card flush">' + (rows || '<p class="empty" style="padding:24px">기록이 없어요. <a class="link" target="_blank" rel="noopener" href="' + esc(S.links.actions) + '">GitHub Actions에서 보기</a></p>') + "</div>"
      + '<section class="sec"><h2>열린 이슈</h2><p class="sub">사람이 확인해야 하는 문제예요.</p><div class="card flush">' + (GH.issues ? (issues || '<p class="empty" style="padding:24px">열린 이슈가 없어요.</p>') : '<p class="empty" style="padding:24px">불러오지 못했어요.</p>') + "</div>"
      + '<p style="margin-top:12px"><a class="link" target="_blank" rel="noopener" href="' + esc(S.links.issues) + '">이슈 전체 →</a> <a class="link" target="_blank" rel="noopener" href="' + esc(S.links.pulls) + '">PR →</a></p></section>';
  };

  V.quality = function () {
    const chk = (S.checks || []).map((c) => '<div class="check">' + dot(c.ok ? "ok" : "bad") + "<div><b>" + esc(c.label) + "</b><small>" + esc(c.detail || "") + '</small></div><span class="' + (c.ok ? "t-ok" : "t-bad") + '" style="font-weight:700;font-size:13px">' + (c.ok ? "통과" : "확인") + "</span></div>").join("");
    const cov = (S.coverage || []).map((c) => '<div class="cov-row"><div class="h"><b>' + esc(c.label) + "</b><span>" + esc(c.note || "") + "</span><em>" + pct(c.ratio) + '</em></div><div class="bar ' + (c.ratio != null && c.ratio < (c.warn_below || 0) ? "warn" : "") + '"><i class="a" style="width:' + Math.max((c.ratio || 0) * 100, c.ratio > 0 ? 1 : 0) + '%"></i></div></div>').join("");
    return head("데이터 품질", "점검 항목과 채움률", "실측값으로만 판단해요. 항목은 빌드마다 다시 계산돼요.")
      + '<div class="card">' + (S.issues.map(issueRow).join("") || '<p class="empty">점검 항목이 없어요.</p>') + "</div>"
      + '<section class="sec"><div class="grid g2">' + card("자동 점검", "형식·갱신·건수 확인", chk || '<p class="empty">등록된 점검이 없어요.</p>') + card("채움률", "필드가 채워진 비율(측정 가능한 자료만)", cov ? '<div class="cov">' + cov + "</div>" : '<p class="empty">이 서비스는 아직 채움률 측정 항목이 없어요. service.json 의 coverage 로 추가할 수 있어요.</p>') + "</div></section>";
  };

  V.storage = function () {
    const s = S.storage, bd = s.breakdown || {}, tot = s.bytes, sp = 100 * tot / s.limit_bytes;
    const parts = Object.keys(bd).sort((a, b) => bd[b] - bd[a]).map((k) => "<tr><td><b>" + esc(k) + '</b></td><td class="num">' + bytes(bd[k]) + '</td><td class="num">' + pct(bd[k] / tot) + "</td></tr>").join("");
    return head("저장소", "저장소 용량", "GitHub 저장소·Pages 배포물은 1GB 이하를 권장해요. 큰 원장은 저장소 밖(R2·릴리스·외장 볼트)에 둬요.")
      + '<div class="grid g2">' + card("저장소 작업 사본 용량", "", '<div style="font-size:40px;font-weight:800;letter-spacing:-.05em;margin:12px 0 4px">' + bytes(tot) + '</div><p style="font-size:14px;color:var(--mute);margin-bottom:16px">권장 상한 ' + bytes(s.limit_bytes) + " 중 " + pct(tot / s.limit_bytes, 1) + '</p><div class="bar ' + (sp > 80 ? "bad" : sp > 60 ? "warn" : "") + '"><i class="a" style="width:' + Math.min(sp, 100) + '%"></i></div>')
      + card("용량 추이", "빌드마다 하루 한 점", chart((p) => p.bytes, "용량", "#1d4ed8")) + "</div>"
      + '<section class="sec"><div class="card flush"><table class="tbl"><thead><tr><th>구성</th><th class="num">용량</th><th class="num">비중</th></tr></thead><tbody>' + (parts || '<tr><td colspan="3" class="t-mute">구성 정보 없음</td></tr>') + "</tbody></table></div></section>";
  };

  V.hub = function () {
    const h = S.hub, o = OBS || {}, age = o.observed_at ? (Date.now() - new Date(o.observed_at)) / 3600000 : null, st = o.stages || {}, cn = o.counts || {};
    const checks = [
      ["원장 형식(schema)", o.schema === "lets_observability_v1", o.schema || "없음"],
      ["run_id가 실행마다 고유", !!o.run_id, o.run_id || "없음"],
      ["observed_at이 36시간 이내", age != null && age < 36, o.observed_at ? kst(o.observed_at, true) + " (" + ago(o.observed_at) + ")" : "없음"],
      ["단계 상태(stages.collect.status)", !!(st.collect && st.collect.status), st.collect ? (stWord[st.collect.status] || st.collect.status) : "없음"],
      ["records(전체 건수) 실측", typeof cn.records === "number", num(cn.records)]
    ];
    const chk = checks.map((c) => '<div class="check">' + dot(c[1] ? "ok" : "warn") + "<div><b>" + esc(c[0]) + "</b><small>" + esc(c[2]) + '</small></div><span class="' + (c[1] ? "t-ok" : "t-warn") + '" style="font-weight:700;font-size:13px">' + (c[1] ? "통과" : "확인") + "</span></div>").join("");
    const hub = HUB && (HUB.services || []).filter((x) => x.id === S.service_id)[0];
    const hubCard = hub
      ? card("허브가 보는 " + S.service_name, esc(kst(HUB.generated_at, true)) + " 집계 (" + esc(ago(HUB.generated_at)) + ")", '<div style="font-size:22px;font-weight:700;margin:16px 0 4px;letter-spacing:-.03em">' + dot(hub.status === "healthy" ? "ok" : "warn") + esc(hub.label || hub.status) + '</div><p style="font-size:14px;color:var(--ink2)">' + esc(hub.detail || "") + '</p><dl class="kv" style="margin-top:18px"><dt>다음 조치(허브 제안)</dt><dd>' + esc(hub.next || "—") + "</dd><dt>열린 이슈</dt><dd>" + num(hub.open_issues) + "건</dd></dl>")
      : card("허브가 보는 " + S.service_name, "", '<p class="empty">허브 파일을 불러오지 못했거나 이 서비스 항목이 아직 없어요. <a class="link" target="_blank" rel="noopener" href="' + esc(h.hub_url) + '">렛츠허브 열기</a></p>');
    const eps = [["허브가 읽는 관측 원장", h.observability_url, "수집·분석·품질·배포 단계와 건수"], ["관리 상태 JSON (이 화면의 원본)", h.status_url, "KPI·자료 현황·점검 항목·저장소. 공개 읽기 전용"], ["관리 화면", h.admin_url, "비밀번호 화면 잠금이 있는 화면"], ["렛츠허브 관제", h.hub_url, "전체 서비스 운영 현황"]].concat(S.feeds || []);
    const ep = eps.map((e) => '<div class="ep"><div><b>' + esc(e[0]) + "</b><code>" + esc(e[1]) + '</code><div style="font-size:12px;color:var(--mute);margin-top:3px">' + esc(e[2]) + '</div></div><div class="acts"><button class="link" data-copy="' + esc(e[1]) + '">복사</button><a class="link" target="_blank" rel="noopener" href="' + esc(e[1]) + '">열기</a></div></div>').join("");
    return head("연동", "허브와 이어지는 데이터", "렛츠허브는 서비스마다 <code>data/observability/latest.json</code> 과 <code>data/admin/status.json</code> 을 읽어 운영 현황을 만들어요.")
      + '<div class="grid g2">' + card("허브 원장 계약 점검", "", chk) + hubCard + "</div>"
      + '<section class="sec"><h2>연동 주소</h2><div class="card" style="margin-top:14px">' + ep + "</div></section>"
      + '<section class="sec"><h2>바로가기</h2><div class="card"><div style="display:flex;gap:6px 22px;flex-wrap:wrap">'
      + Object.keys(S.links).map((k) => '<a class="link" target="_blank" rel="noopener" href="' + esc(S.links[k]) + '">' + esc({ site: "사이트", repo: "저장소", actions: "Actions", issues: "이슈", pulls: "PR", pages_settings: "Pages 설정", docs: "운영 문서" }[k] || k) + " ↗</a>").join("") + "</div></div></section>";
  };

  /* 데일리 차트 값 읽기 — 모바일에는 hover가 없다 */
  document.addEventListener("click", (ev) => {
    const t = ev.target && ev.target.closest ? ev.target.closest(".dc-bar") : null;
    if (!t) return;
    const box = t.closest(".dchart");
    if (!box) return;
    const read = box.querySelector(".dchart-read");
    if (!read) return;
    const d = t.getAttribute("data-delta");
    read.textContent = t.getAttribute("data-date") + " · " + num(Number(t.getAttribute("data-count"))) + (box.getAttribute("data-unit") || "건")
      + (d === "" || d == null ? "" : " · " + (Number(d) > 0 ? "+" : "") + num(Number(d)) + (box.getAttribute("data-unit") || "건"));
    box.querySelectorAll(".dc-bar").forEach((el) => el.classList.toggle("is-picked", el === t));
  });

  /* ---------------- 라우터 */
  const ROUTES = [["overview", "개요"], ["pipeline", "수집 파이프라인"], ["deploy", "배포·빌드"], ["quality", "데이터 품질"], ["storage", "저장소"], ["hub", "연동"]];
  const route = () => { const r = location.hash.replace(/^#\/?/, "") || "overview"; return V[r] ? r : "overview"; };
  function render() {
    if (!S) return;
    const r = route(), nIssues = S.issues.filter((i) => i.severity === "high").length;
    $("#rail").innerHTML = '<div class="grp">운영</div>' + ROUTES.map((x) => '<a href="#/' + x[0] + '" class="' + (x[0] === r ? "on" : "") + '"' + (x[0] === r ? ' aria-current="page"' : "") + ">" + x[1] + (x[0] === "quality" && nIssues ? '<span class="n">' + nIssues + "</span>" : "") + "</a>").join("")
      + '<div class="grp">바로가기</div><a class="ext" target="_blank" rel="noopener" href="../">사이트 보기</a><a class="ext" target="_blank" rel="noopener" href="' + esc(S.links.actions) + '">Actions</a><a class="ext" target="_blank" rel="noopener" href="' + esc(S.hub.hub_url) + '">렛츠허브</a>';
    $("#topMeta").innerHTML = "<span>빌드 <b>" + esc(ago(S.build.built_at)) + "</b></span><span>읽기 전용</span>";
    $("#main").innerHTML = V[r]() + '<p class="foot">이 화면의 수치는 빌드가 남긴 실측 파일(data/admin/status.json)과 GitHub·렛츠허브의 공개 파일을 그대로 보여 줘요. 수정 기능과 비밀값은 없어요. 비밀번호 잠금은 브라우저 안의 화면 잠금이며 서버 인증이 아니에요.</p>';
    document.title = ROUTES.filter((x) => x[0] === r)[0][1] + " · 관리 · " + S.service_name;
    const chips = $("#wfChips");
    if (chips) chips.addEventListener("click", (e) => { const b = e.target.closest("[data-wf]"); if (!b) return; sessionStorage.setItem(KEY + "_wf", b.getAttribute("data-wf")); render(); });
  }
  function start() {
    document.body.classList.remove("locked");
    $("#gate").hidden = true;
    $("#app").hidden = false;
    loadAll(false).then(render).catch(() => { $("#main").innerHTML = head("오류", "상태 파일을 불러오지 못했어요", "data/admin/status.json 이 아직 만들어지지 않았을 수 있어요. 잠시 뒤 새로고침해 주세요."); });
    window.scrollTo(0, 0);
  }
  $("#main").addEventListener("click", (e) => { const b = e.target.closest("[data-copy]"); if (!b) return; if (navigator.clipboard) navigator.clipboard.writeText(b.getAttribute("data-copy")); b.textContent = "복사됨"; setTimeout(() => { b.textContent = "복사"; }, 1400); });
  window.addEventListener("hashchange", () => { render(); window.scrollTo(0, 0); });

  /* ---------------- 잠금·비밀번호 */
  const form = $("#gateForm"), msg = $("#gateMsg");
  if (!LPAuth.supported) { msg.textContent = "이 브라우저는 보안 연결(HTTPS)에서만 로그인할 수 있어요."; $("#gateBtn").disabled = true; }
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const pw = $("#gatePw").value;
    $("#gateBtn").disabled = true;
    LPAuth.login(pw).then((r) => {
      $("#gateBtn").disabled = false;
      if (r.ok) { $("#gatePw").value = ""; start(); } else { msg.textContent = r.wait ? r.wait + "초 뒤에 다시 시도해 주세요." : "비밀번호가 맞지 않아요."; $("#gatePw").select(); }
    });
  });
  $("#btnOut").addEventListener("click", () => { LPAuth.logout(); location.reload(); });
  $("#btnRefresh").addEventListener("click", () => { loadAll(true).then(render); });
  const dlg = $("#pwDlg"), pm = $("#pwMsg");
  $("#btnPw").addEventListener("click", () => { pm.textContent = ""; $("#pwForm").reset(); $("#pwReset").hidden = !LPAuth.isCustom(); dlg.showModal(); });
  $("#pwCancel").addEventListener("click", () => dlg.close());
  $("#pwReset").addEventListener("click", () => { LPAuth.resetLocal(); pm.style.color = "var(--ok)"; pm.textContent = "이 기기의 변경을 지웠어요. 기본 비밀번호로 돌아갔어요."; $("#pwReset").hidden = true; });
  $("#pwForm").addEventListener("submit", (e) => {
    e.preventDefault();
    LPAuth.change($("#pwOld").value, $("#pwNew").value).then((r) => {
      pm.style.color = r.ok ? "var(--ok)" : "var(--bad)";
      pm.textContent = r.ok ? "비밀번호를 바꿨어요. 이 기기에서만 적용돼요." : r.reason;
      if (r.ok) setTimeout(() => dlg.close(), 900);
    });
  });
  if (LPAuth.isLoggedIn()) start();
})();
