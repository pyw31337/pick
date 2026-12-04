/* 렛츠 서비스 공통 관리 화면 잠금(렛츠피플·렛츠아트 구조) — 브라우저 안에서만 동작하는 '화면 잠금'입니다.
 * 서버가 없는 정적 사이트라 진짜 인증이 아닙니다. 그래서 이 화면에는 읽기 전용 실측값(집계)만 둡니다(비밀키·토큰·비공개 등급 자료 없음).
 * 비밀번호 원문은 어디에도 저장하지 않고, PBKDF2-SHA256(WebCrypto) 해시만 비교합니다.
 *  - 기본 해시: 아래 DEFAULT (초기 비밀번호용)
 *  - 비밀번호 변경: 이 기기(localStorage)에만 새 해시를 저장 → 다른 기기에는 적용되지 않음
 *  - 로그인 유지: sessionStorage (탭을 닫으면 해제, 최대 8시간)
 */
(function () {
  "use strict";
  var DEFAULT = { salt: "292fe826a09b2b2a7046d00490decc9f", iter: 150000, hash: "06d1c7120657c809225a266be13c5b37113435b1185864431c735e1d638f0a6d" };
  var K_HASH = "lets_admin_pw_v1", K_SESS = "lets_admin_session_v1", K_FAIL = "lets_admin_fail_v1", TTL = 8 * 3600 * 1000;

  function hex(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ("0" + b.toString(16)).slice(-2); }).join(""); }
  function unhex(s) { var a = new Uint8Array(s.length / 2); for (var i = 0; i < a.length; i++) a[i] = parseInt(s.substr(i * 2, 2), 16); return a; }
  async function derive(pw, saltHex, iter) {
    var key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
    return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: unhex(saltHex), iterations: iter }, key, 256));
  }
  function same(a, b) { if (a.length !== b.length) return false; var r = 0; for (var i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }
  function current() {
    try { var c = JSON.parse(localStorage.getItem(K_HASH) || "null"); if (c && c.salt && c.hash && c.iter) return c; } catch (e) {}
    return DEFAULT;
  }
  // 실패 3회부터 잠깐(2·4·8…최대 60초) 쉬게 한다. 마지막 실패 시각 기준으로 시간이 지나면 풀린다(예전엔 시간이 아니라 횟수만 봐서 영구 잠김).
  function wait() {
    var f = parseInt(sessionStorage.getItem(K_FAIL) || "0", 10), t = parseInt(sessionStorage.getItem(K_FAIL + "_t") || "0", 10);
    if (f < 3) return 0;
    return Math.max(0, Math.ceil((t + Math.min(60, Math.pow(2, f - 2)) * 1000 - Date.now()) / 1000));
  }

  window.LPAuth = {
    supported: !!(window.crypto && crypto.subtle),
    isLoggedIn: function () {
      try { var s = JSON.parse(sessionStorage.getItem(K_SESS) || "null"); return !!(s && Date.now() - s.t < TTL); } catch (e) { return false; }
    },
    logout: function () { sessionStorage.removeItem(K_SESS); },
    isCustom: function () { return current() !== DEFAULT; },
    waitSeconds: wait,
    login: async function (pw) {
      if (wait() > 0) return { ok: false, wait: wait() };
      var c = current(), h = await derive(String(pw || ""), c.salt, c.iter), ok = same(h, c.hash);
      // 이 기기에 예전에 바꿔 둔 비밀번호가 남아 있어도, 기본 비밀번호(0602)로는 항상 들어올 수 있게 한다.
      if (!ok && c !== DEFAULT) ok = same(await derive(String(pw || ""), DEFAULT.salt, DEFAULT.iter), DEFAULT.hash);
      if (ok) { sessionStorage.setItem(K_SESS, JSON.stringify({ t: Date.now() })); sessionStorage.removeItem(K_FAIL); sessionStorage.removeItem(K_FAIL + "_t"); return { ok: true }; }
      var f = parseInt(sessionStorage.getItem(K_FAIL) || "0", 10) + 1; sessionStorage.setItem(K_FAIL, String(f)); sessionStorage.setItem(K_FAIL + "_t", String(Date.now()));
      return { ok: false, wait: wait() };
    },
    change: async function (oldPw, newPw) {
      var c = current();
      if (!same(await derive(String(oldPw || ""), c.salt, c.iter), c.hash)) return { ok: false, reason: "현재 비밀번호가 맞지 않아요." };
      if (String(newPw || "").length < 4) return { ok: false, reason: "새 비밀번호는 4자 이상이어야 해요." };
      var salt = hex(crypto.getRandomValues(new Uint8Array(16)));
      localStorage.setItem(K_HASH, JSON.stringify({ salt: salt, iter: DEFAULT.iter, hash: await derive(String(newPw), salt, DEFAULT.iter) }));
      return { ok: true };
    },
    resetLocal: function () { localStorage.removeItem(K_HASH); }
  };
})();
