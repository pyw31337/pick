"""렛츠픽 디자인시스템 이행 변환 (2026-12-12).

저장소 루트에서 실행하면 8파일(진입 HTML 3종 + CSS 5종)을 변환한다.
순서: 진입 HTML 토큰 링크·캐시버스터 → lets-pick.css 루트 매핑 →
CSS 리터럴 치환 → lds-controls 의미 충돌 수정 → 인라인 style 블록.
각 치환은 횟수를 assert로 검증하고, 마지막에 치환 횟수를 출력한다.
"""
import collections
import pathlib
import re

E = pathlib.Path('.')
counts = collections.Counter()

TOKENS_LINK = '<link rel="stylesheet" href="https://pyw31337.github.io/lets/sdk/lds-tokens.css?v=1.0.0">'
BASE_LINK = '<link rel="stylesheet" href="https://pyw31337.github.io/lets/sdk/lds-base.css?v=1.0.0">'


def exact(path, pairs, label):
    s = path.read_text()
    for old, new, want in pairs:
        got = s.count(old)
        assert got == want, f'{path}: {old!r} count {got} != {want}'
        s = s.replace(old, new)
        counts[label] += got
    path.write_text(s)


exact(E / 'index.html', [
    ('<link rel="stylesheet" href="./lets-pick.css" />',
     TOKENS_LINK + '\n    ' + BASE_LINK + '\n'
     '    <link rel="stylesheet" href="./lets-pick.css?v=20261212a" />', 1),
], 'index token links/cachebuster')
exact(E / '404.html', [
    ('<style>', TOKENS_LINK + '\n' + BASE_LINK + '\n<style>', 1),
], '404 token links')

FS = {'12': 'fs-caption, 12', '12.5': 'fs-caption, 12',
      '13': 'fs-sm, 13', '13.5': 'fs-sm, 13',
      '14': 'fs-body, 15', '15': 'fs-body, 15',
      '16': 'fs-lg, 17', '17': 'fs-lg, 17', '18': 'fs-lg, 17',
      '19': 'fs-h3, 20', '20': 'fs-h3, 20', '21': 'fs-h3, 20',
      '22': 'fs-h2, 24', '24': 'fs-h2, 24', '25': 'fs-h2, 24',
      '28': 'fs-h1, 32'}
SP = {'4': 'sp-1, 4', '5': 'sp-1, 4',
      '6': 'sp-2, 8', '7': 'sp-2, 8', '8': 'sp-2, 8', '9': 'sp-2, 8',
      '10': 'sp-3, 12', '11': 'sp-3, 12', '12': 'sp-3, 12', '13': 'sp-3, 12',
      '14': 'sp-4, 16', '15': 'sp-4, 16', '16': 'sp-4, 16', '17': 'sp-4, 16',
      '18': 'sp-5, 20', '20': 'sp-5, 20',
      '22': 'sp-6, 24', '24': 'sp-6, 24', '26': 'sp-6, 24', '28': 'sp-6, 24',
      '30': 'sp-8, 32', '32': 'sp-8, 32', '34': 'sp-8, 32', '36': 'sp-8, 32',
      '38': 'sp-10, 40', '40': 'sp-10, 40', '42': 'sp-10, 40',
      '44': 'sp-12, 48', '46': 'sp-12, 48', '48': 'sp-12, 48', '50': 'sp-12, 48',
      '56': 'sp-16, 64', '60': 'sp-16, 64', '64': 'sp-16, 64',
      '68': 'sp-16, 64', '72': 'sp-16, 64', '80': 'sp-16, 64'}
RADIUS = {'3': 'r-sm, 6', '4': 'r-sm, 6', '5': 'r-sm, 6', '6': 'r-sm, 6',
          '7': 'r-md, 10', '8': 'r-md, 10', '9': 'r-md, 10', '10': 'r-md, 10',
          '12': 'r-lg, 16', '13': 'r-lg, 16', '14': 'r-lg, 16',
          '15': 'r-lg, 16', '16': 'r-lg, 16', '18': 'r-lg, 16',
          '20': 'r-xl, 24', '25': 'r-xl, 24',
          '99': 'r-full, 999', '999': 'r-full, 999'}
FW = {'650': '600'}


def tok(spec):
    name, val = spec.split(', ')
    return f'var(--lds-{name}, {val}px)'


def decl_sub(s, props, mapping, label):
    def repl(m):
        if 'clamp(' in m.group(2) or 'var(' in m.group(2) or 'calc(' in m.group(2):
            return m.group(0)

        def one(mm):
            v = mm.group(1)
            if v in mapping:
                counts[f'{label} {v}'] += 1
                return tok(mapping[v])
            return mm.group(0)
        return m.group(1) + re.sub(r'(?<![0-9.\-])([0-9]+(?:\.[0-9]+)?)px\b', one, m.group(2))
    return re.sub(r'((?:' + props + r')\s*:\s*)([^;}]+)', repl, s)


def font_shorthand(s):
    def repl(m):
        v = m.group(2)
        if v in FS:
            counts[f'font shorthand {v}'] += 1
            return m.group(1) + tok(FS[v]) + (m.group(3) or '')
        return m.group(0)
    return re.sub(r'(font\s*:\s*(?:[0-9]+\s+)?)([0-9]+(?:\.[0-9]+)?)px(/[\d.]+)?(?=\s)',
                  repl, s)


def literal_rules(s):
    s = font_shorthand(s)
    s = decl_sub(s, r'font-size', FS, 'font-size')
    s = decl_sub(s, r'(?:margin|padding)(?:-[a-z]+)?|gap|row-gap|column-gap', SP, 'spacing')
    s = decl_sub(s, r'border-radius', RADIUS, 'radius')

    def fw(m):
        if m.group(2) in FW:
            counts[f'font-weight {m.group(2)}'] += 1
            return m.group(1) + FW[m.group(2)]
        return m.group(0)
    s = re.sub(r'(font-weight\s*:\s*)([0-9]+)\b', fw, s)
    s, n = re.subn(r'(min-height\s*:\s*)44px\b', r'\g<1>var(--lds-hit, 44px)', s)
    counts['min-height 44'] += n
    return s


p = E / 'lets-pick.css'
exact(p, [
    ('--purple:#dfc8ff;--radius:24px}',
     '--purple:#dfc8ff;--radius:var(--lds-r-xl,24px);\n'
     '  /* 디자인시스템 이행: 액센트 배리에이션(민트)만 토큰으로 덮어쓴다.\n'
     '     종이색·잉크·선 색은 밝은 바탕 전용이라 리터럴로 유지한다\n'
     '     (다크에서 뒤집히는 토큰에 매핑하면 종이 바탕과 충돌). */\n'
     '  --lds-accent:var(--mint-deep);--lds-accent-deep:#0f7a68;\n'
     '  --lds-accent-soft:#d9f6ea;--lds-focus:var(--mint-deep)}', 1),
    ('.page-shell{max-width:1440px;margin:0 auto;padding:0 clamp(22px,5vw,76px)}',
     '.page-shell{max-width:var(--lds-page-max,1320px);margin:0 auto;'
     'padding:0 var(--lds-gutter,clamp(16px,4vw,32px))}', 1),
    ('h1{font-size:clamp(42px,6vw,78px);',
     'h1{font-size:var(--lds-fs-display,clamp(32px,5vw,48px));', 1),
    ('.section-heading h2{font-size:clamp(34px,4.5vw,58px);',
     '.section-heading h2{font-size:clamp(32px,4.5vw,48px);', 1),
    ('.closing h2{font-size:clamp(38px,5vw,64px);',
     '.closing h2{font-size:clamp(32px,5vw,48px);', 1),
    ('h1{font-size:48px}', 'h1{font-size:var(--lds-fs-display,clamp(32px,5vw,48px))}', 1),
    ('.section-heading h2{font-size:39px}',
     '.section-heading h2{font-size:var(--lds-fs-h1,32px)}', 1),
    ('.closing h2{font-size:45px}',
     '.closing h2{font-size:var(--lds-fs-display,clamp(32px,5vw,48px))}', 1),
    ('.section{padding:clamp(95px,12vw,160px) 0}',
     '.section{padding:var(--lds-sec-gap,clamp(40px,6vw,72px)) 0}', 1),
    ('.how-section{padding:0 0 clamp(100px,12vw,160px)}',
     '.how-section{padding:0 0 var(--lds-sec-gap,clamp(40px,6vw,72px))}', 1),
    ('.install-section{display:block;padding-bottom:145px}',
     '.install-section{display:block;'
     'padding-bottom:var(--lds-sec-gap,clamp(40px,6vw,72px))}', 1),
    ('.details-section{padding:0 0 150px}',
     '.details-section{padding:0 0 var(--lds-sec-gap,clamp(40px,6vw,72px))}', 1),
    ('.closing{padding:100px 30px 115px;',
     '.closing{padding:var(--lds-sec-gap,clamp(40px,6vw,72px)) '
     'var(--lds-sp-8,32px) var(--lds-sec-gap,clamp(40px,6vw,72px));', 1),
    ('.section{padding:92px 0}',
     '.section{padding:var(--lds-sec-gap,clamp(40px,6vw,72px)) 0}', 1),
    ('padding:clamp(76px,10vw,145px) 0 100px}',
     'padding:var(--lds-sec-gap,clamp(40px,6vw,72px)) 0 '
     'var(--lds-sec-gap,clamp(40px,6vw,72px))}', 1),
], 'lets-pick root/special')
p.write_text(literal_rules(p.read_text()))

exact(E / 'popup.css', [
    (':root{--brand:#3ecf8e;--brand-hover:#65d9a5;',
     ':root{--brand:#3ecf8e;--brand-hover:#65d9a5;'
     '--lds-accent:var(--brand);--lds-accent-deep:var(--brand-hover);'
     '--lds-focus:var(--brand);', 1),
    ('.filters input,.filters select{height:32px;border:1px solid var(--border);'
     'border-radius:6px;background:var(--surface);color:var(--fg);padding:0 9px;font:inherit}',
     '.filters input,.filters select{height:32px;border:1px solid var(--border);'
     'border-radius:6px;background:var(--surface);color:var(--fg);padding:0 9px;'
     'font:inherit;font-size:var(--lds-input-fs,16px)}', 1),
], 'popup root/input')
exact(E / 'downloader.css', [
    (':root{--brand:#10b981;',
     ':root{--brand:#10b981;--lds-accent:var(--brand);'
     '--lds-accent-deep:#047857;--lds-focus:var(--brand);', 1),
    ('select{padding:6px 8px;border:1px solid var(--line);border-radius:8px;font:inherit}',
     'select{padding:6px 8px;border:1px solid var(--line);border-radius:8px;'
     'font:inherit;font-size:var(--lds-input-fs,16px)}', 1),
], 'downloader root/input')
exact(E / 'content.css', [
    ('  --sl-radius:6px;',
     '  --sl-radius:var(--lds-r-sm,6px);\n'
     '  --lds-accent:var(--sl-brand);--lds-accent-deep:var(--sl-brand-hover);'
     '--lds-focus:var(--sl-brand);', 1),
    ('.sl-search,.sl-select{height:32px;border:1px solid var(--sl-border);'
     'border-radius:6px;background:var(--sl-surface);color:var(--sl-ink);'
     'font:12px/1.2 var(--sl-font);padding:0 9px;min-width:0}',
     '.sl-search,.sl-select{height:32px;border:1px solid var(--sl-border);'
     'border-radius:6px;background:var(--sl-surface);color:var(--sl-ink);'
     'font:inherit;font-size:var(--lds-input-fs,16px);padding:0 9px;min-width:0}', 1),
], 'content root/input')
for name in ['popup.css', 'downloader.css', 'content.css']:
    p = E / name
    p.write_text(literal_rules(p.read_text()))

p = E / 'lds-controls.css'
s = p.read_text()
s, n = re.subn(r'var\(--lds-muted, #f1f3f6\)', 'var(--lds-surface-2, #2e2e2e)', s)
assert n == 7, f'lds-controls muted semantics: {n}'
counts['lds-controls muted->surface-2'] += n
p.write_text(s)
exact(p, [
    ('  --lds-surface: var(--surface, #242424); --lds-muted: var(--overlay, #2e2e2e);',
     '  --lds-surface: var(--surface, #242424); --lds-surface-2: var(--overlay, #2e2e2e);\n'
     '  --lds-muted: var(--muted, #9a9a9a);', 1),
], 'lds-controls bridge')
p.write_text(literal_rules(p.read_text()))

exact(E / 'options.html', [
    ('body{font:14px/1.6 ui-sans-serif,system-ui,-apple-system,'
     '"Apple SD Gothic Neo","Malgun Gothic",sans-serif;max-width:720px;',
     'body{font:14px/1.6 ui-sans-serif,system-ui,-apple-system,'
     '"Apple SD Gothic Neo","Malgun Gothic",sans-serif;'
     'max-width:var(--lds-page-max-narrow,880px);', 1),
    ('input[type=text],select{height:32px;border:1px solid var(--border);'
     'border-radius:6px;background:var(--bg);color:var(--fg);padding:0 9px;font:inherit}',
     'input[type=text],select{height:32px;border:1px solid var(--border);'
     'border-radius:6px;background:var(--bg);color:var(--fg);padding:0 9px;'
     'font:inherit;font-size:var(--lds-input-fs,16px)}', 1),
    ('button{height:34px;border:1px solid var(--brand);border-radius:6px;'
     'background:var(--brand);color:#111;font:600 13px/1 inherit;',
     'button{height:34px;border:1px solid var(--brand);border-radius:6px;'
     'background:var(--brand);color:#111;font:inherit;'
     'font-size:var(--lds-fs-sm,13px);font-weight:600;', 1),
], 'options special')
exact(E / '404.html', [
    ('h1{margin:8px 0 10px;font-size:clamp(22px,6vw,28px);line-height:1.35}',
     'h1{margin:8px 0 10px;font-size:clamp(20px,6vw,24px);line-height:1.35}', 1),
], '404 clamp')
for name in ['index.html', 'options.html', '404.html']:
    p = E / name
    s = p.read_text()

    def style_repl(m):
        counts['inline style blocks'] += 1
        return m.group(1) + literal_rules(m.group(2)) + m.group(3)
    s2 = re.sub(r'(<style[^>]*>)(.*?)(</style>)', style_repl, s, flags=re.S)
    assert s2 != s, name
    p.write_text(s2)

for k in sorted(counts):
    print(k, counts[k])
print('total', sum(counts.values()))
