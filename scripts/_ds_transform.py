import json, pathlib, sys, zipfile

root = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else '.')
new = sys.argv[2] if len(sys.argv) > 2 else '1.5.1'

mp = root / 'manifest.json'
manifest = json.loads(mp.read_text())
old = manifest['version']
assert old != new, f'already {new}'
old_zip = root / 'assets' / f'lets-pick-v{old}.zip'
new_zip = root / 'assets' / f'lets-pick-v{new}.zip'
assert old_zip.exists(), f'missing {old_zip}'
assert not new_zip.exists(), f'{new_zip} already exists'

manifest['version'] = new
mp.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')

with zipfile.ZipFile(old_zip) as zin:
    names = zin.namelist()
    assert 'manifest.json' in names, 'old zip has no manifest at root'
    missing = [n for n in names if not n.endswith('/') and not (root / n).is_file()]
    assert not missing, f'zip entries missing in tree: {missing}'
    with zipfile.ZipFile(new_zip, 'w', zipfile.ZIP_DEFLATED) as zout:
        for n in names:
            if n.endswith('/'):
                continue
            zout.write(root / n, n)
print(f'zip: {new_zip.name} entries={len([n for n in names if not n.endswith("/")])}')

ip = root / 'index.html'
s = ip.read_text()
n = s.count(f'v{old}') + s.count(f'?v={old}')
assert 3 <= n <= 12, f'index.html version count={n}'
s = s.replace(f'?v={old}', f'?v={new}').replace(f'v{old}', f'v{new}').replace(f'>{old}<', f'>{new}<')
assert f'lets-pick-v{new}.zip' in s and old not in s
ip.write_text(s)
print(f'index.html: v{old} -> v{new} x{n}')
print(f'manifest: {old} -> {new}')
