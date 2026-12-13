const api = globalThis.chrome;
const $ = s => document.querySelector(s);
$('#ver').textContent = api.runtime.getManifest().version;

api.storage.local.get('slPrefs', data => {
  const p = data.slPrefs || {};
  $('#altClick').checked = p.altClick !== false;
  $('#autoVideo').checked = p.autoVideo !== false;
  $('#dock').value = p.dock === 'left' ? 'left' : 'right';
  $('#folder').value = p.folder || '';
});

$('#save').onclick = () => {
  const folder = $('#folder').value.trim().replace(/[\\:*?"<>|]+/g, '_').replace(/^\/+|\/+$/g, '');
  api.storage.local.get('slPrefs', data => {
    api.storage.local.set({
      slPrefs: {
        ...(data.slPrefs || {}),
        altClick: $('#altClick').checked,
        autoVideo: $('#autoVideo').checked,
        dock: $('#dock').value,
        folder
      }
    }, () => {
      $('#saved').textContent = '저장했습니다';
      setTimeout(() => { $('#saved').textContent = ''; }, 1800);
    });
  });
};

$('#shortcuts').onclick = () => {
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
};

if (api.commands?.getAll) {
  api.commands.getAll(cmds => {
    const get = name => cmds.find(c => c.name === name)?.shortcut || '(지정 안 됨)';
    $('#k-panel').textContent = get('open-panel');
    $('#k-inspect').textContent = get('inspect-selection');
  });
}
