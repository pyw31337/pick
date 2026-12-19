/* 렛츠픽 — LDS §32 마이크로인터랙션 연결(공용 SDK window.LDSMotion 호출만 한다).
   04 흔들어 알리기·07 당기면 늘어나기·08 버튼 안 로딩·09 체크로 끝내기·02/03 설치 화면 펼치기. */
(function () {
  'use strict';
  function L() { return window.LDSMotion; }

  /* 토스트(기존 동작 유지) */
  function toast(msg) {
    var t = document.getElementById('copy-addr-toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'copy-addr-toast';
      t.setAttribute('role', 'status');
      t.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147482500;background:#17201b;color:#fff;padding:10px 16px;border-radius:999px;font-size:14px;box-shadow:0 8px 24px rgba(0,0,0,.25);opacity:0;transition:opacity .2s;pointer-events:none;max-width:90vw;text-align:center';
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.style.opacity = '1';
    clearTimeout(t._timer);
    t._timer = setTimeout(function () { t.style.opacity = '0'; }, 2600);
  }

  function fallbackCopy(addr) {
    try {
      var ta = document.createElement('textarea');
      ta.value = addr;
      ta.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) { return false; }
  }

  /* 08 버튼 안 로딩 + 09 체크로 끝내기 + 04 실패 시 흔들기 — 주소 복사 */
  document.addEventListener('click', function (e) {
    var btn = e.target.closest ? e.target.closest('[data-copy-addr]') : null;
    if (!btn) return;
    var addr = btn.getAttribute('data-copy-addr');
    var M = L();
    var finish = function (ok) {
      if (M) {
        if (ok) { M.setButtonDone(btn, { resetAfter: 1600 }); }
        else { M.shake(btn); }
      }
      toast(ok ? '주소를 복사했습니다 — 주소창에 붙여넣으세요' : '복사에 실패했습니다 — 주소창에 ' + addr + '를 직접 입력하세요.');
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      if (M) M.setButtonLoading(btn, true);
      navigator.clipboard.writeText(addr).then(function () {
        if (M) M.setButtonLoading(btn, false);
        finish(true);
      }, function () {
        if (M) M.setButtonLoading(btn, false);
        finish(fallbackCopy(addr));
      });
    } else {
      finish(fallbackCopy(addr));
    }
  });

  /* 09 다운로드 버튼: 누르면 완료 체크 */
  document.addEventListener('click', function (e) {
    var a = e.target.closest ? e.target.closest('[data-lds-download]') : null;
    if (!a) return;
    var M = L();
    if (M) M.setButtonDone(a, { resetAfter: 1600 });
  });

  /* 02 그 자리에서 펼치기 + 03 뒤를 어둡게 — 설치 화면 확대 모달 */
  function initLightbox() {
    var zoom = document.querySelector('[data-pick-zoom]');
    var box = document.getElementById('pickLightbox');
    var scrim = document.getElementById('pickLightboxScrim');
    var panel = document.getElementById('pickLightboxPanel');
    if (!zoom || !box || !scrim || !panel) return;
    var lastFocus = null;
    function open() {
      lastFocus = document.activeElement;
      var M = L();
      var show = function () {
        box.hidden = false;
        if (M) M.scrim(true, scrim);
        var cb = box.querySelector('.pick-lightbox-close');
        if (cb) cb.focus();
      };
      if (M && M.expandInPlace) M.expandInPlace(zoom, show, { target: panel, duration: 280 });
      else show();
      document.documentElement.style.overflow = 'hidden';
    }
    function close() {
      var M = L();
      if (M) M.scrim(false, scrim);
      box.hidden = true;
      document.documentElement.style.overflow = '';
      if (lastFocus && lastFocus.focus) lastFocus.focus();
    }
    zoom.addEventListener('click', open);
    zoom.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
    });
    box.addEventListener('click', function (e) {
      if (e.target.closest && e.target.closest('[data-pick-close]')) close();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !box.hidden) close();
      if (e.key === 'Tab' && !box.hidden) {
        var f = box.querySelectorAll('button, [href], img[tabindex]');
        if (!f.length) return;
        var first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    });
  }

  /* 07 당기면 늘어나기 — 맨 위에서 당겨 새로고침(터치 기기) */
  function initPull() {
    var M = L();
    if (!M || !M.bindPull) return;
    var coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    if (!coarse) return;
    M.bindPull(document.documentElement, {
      content: document.body,
      threshold: 72,
      onRefresh: function () { window.location.reload(); }
    });
  }

  function init() {
    initLightbox();
    initPull();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
