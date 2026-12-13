import pathlib
import sys

OLD_JS = "$('#shortcuts').onclick = () => api.tabs.create({ url: 'chrome://extensions/shortcuts' });"

NEW_JS = """$('#shortcuts').onclick = () => {
  const url = 'chrome://extensions/shortcuts';
  let settled = false;
  const show = msg => {
    const el = $('#shortcuts-status');
    if (!el) return;
    el.textContent = msg;
    clearTimeout(show.timer);
    show.timer = setTimeout(() => { el.textContent = ''; }, 6000);
  };
  const fallback = () => {
    if (settled) return;
    settled = true;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(url).then(
        () => show('주소를 복사했습니다 — 주소창에 붙여넣으세요'),
        () => show(`복사가 막혔습니다 — 주소창에 ${url} 를 직접 입력하세요`)
      );
    } else {
      show(`복사가 막혔습니다 — 주소창에 ${url} 를 직접 입력하세요`);
    }
  };
  try {
    const p = api.tabs.create({ url }, () => { if (api.runtime.lastError) fallback(); });
    if (p?.catch) p.catch(() => fallback());
  } catch (e) { fallback(); }
};"""

OLD_CSS = "  #saved{color:var(--brand);font-size:var(--lds-fs-caption, 12px);margin-left:var(--lds-sp-2, 8px)}"
NEW_CSS = "  #saved,#shortcuts-status{color:var(--brand);font-size:var(--lds-fs-caption, 12px);margin-left:var(--lds-sp-2, 8px);overflow-wrap:anywhere}"

OLD_BTN = '  <button id="shortcuts" type="button">단축키 바꾸기</button>'
NEW_BTN = OLD_BTN + '\n  <span id="shortcuts-status" role="status" aria-live="polite"></span>'


def patch(text, old, new, label):
    if new in text:
        print(f"{label}: 이미 적용됨, 건너뜀")
        return text
    count = text.count(old)
    if count != 1:
        raise SystemExit(f"{label}: 앵커가 정확히 1개가 아님 ({count}개)")
    print(f"{label}: 적용")
    return text.replace(old, new)


def main():
    if len(sys.argv) != 2:
        raise SystemExit("사용법: python3 transform.py <pick repo 루트>")
    root = pathlib.Path(sys.argv[1])
    js_path = root / "options.js"
    html_path = root / "options.html"
    js = js_path.read_text(encoding="utf-8")
    html = html_path.read_text(encoding="utf-8")
    new_js = patch(js, OLD_JS, NEW_JS, "options.js shortcuts 핸들러")
    new_html = patch(html, OLD_CSS, NEW_CSS, "options.html 상태 스타일")
    new_html = patch(new_html, OLD_BTN, NEW_BTN, "options.html 상태 span")
    if new_js != js:
        js_path.write_text(new_js, encoding="utf-8")
    if new_html != html:
        html_path.write_text(new_html, encoding="utf-8")
    print("완료")


if __name__ == "__main__":
    main()
