// Run with: node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const SL = require('../shared.js');

test('esc escapes HTML special characters', () => {
  assert.strictEqual(SL.esc('<img src=x onerror="a">&\''), '&lt;img src=x onerror=&quot;a&quot;&gt;&amp;&#39;');
});

test('largestSrcset handles w/x descriptors and commas inside URLs', () => {
  assert.strictEqual(SL.largestSrcset('a.jpg 1x, b.jpg 2x'), 'b.jpg');
  assert.strictEqual(SL.largestSrcset('a.jpg 400w,b.jpg 1600w,c.jpg 800w'), 'b.jpg');
  assert.strictEqual(SL.largestSrcset('https://r.co/w_400,h_300/a.jpg 400w, https://r.co/w_1200,h_900/a.jpg 1200w'), 'https://r.co/w_1200,h_900/a.jpg');
  assert.strictEqual(SL.largestSrcset('only.png'), 'only.png');
  assert.strictEqual(SL.largestSrcset(''), '');
});

test('downloadName keeps a sensible extension', () => {
  assert.strictEqual(SL.downloadName({ url: 'https://a.com/p/photo.jpeg?x=1', type: 'image' }, 'www.foo.com'), 'foo.com-photo.jpg');
  assert.strictEqual(SL.downloadName({ url: 'https://a.com/img?id=3&format=webp', type: 'image' }, 'foo.com'), 'foo.com-img.webp');
  assert.strictEqual(SL.downloadName({ url: 'data:image/svg+xml,abc', type: 'svg', name: 'arrow right' }, 'foo.com'), 'foo.com-arrow-right.svg');
  assert.strictEqual(SL.downloadName({ url: 'https://v.com/stream/abc', type: 'video' }, 'v.com'), 'v.com-abc.mp4');
  assert.strictEqual(SL.downloadName({ url: 'https://cdn.com/fonts/pretendard.woff2', type: 'font' }, 'cdn.com'), 'cdn.com-pretendard.woff2');
});

test('URL lock table: signed / locked CDNs are never rewritten', () => {
  const ig = 'https://scontent-ssn1-1.cdninstagram.com/v/t51.2885-15/1_n.jpg?stp=dst-jpg_e35&_nc_ht=x&oh=abc&oe=def';
  assert.strictEqual(SL.upgradeMediaUrl(ig), ig);
  const shop = 'https://shop-phinf.pstatic.net/2024/a.jpg?type=w860';
  assert.strictEqual(SL.upgradeMediaUrl(shop), shop);
});

test('URL rewrite table still upgrades known hosts', () => {
  assert.match(SL.upgradeMediaUrl('https://images.unsplash.com/photo-1?w=400'), /w=2400/);
  assert.match(SL.upgradeMediaUrl('https://blogfiles.pstatic.net/a/b.jpg?type=w80'), /type=w966/);
});

test('classifyUrl basics', () => {
  assert.strictEqual(SL.classifyUrl('https://x.com/a.mp4').type, 'video');
  assert.strictEqual(SL.classifyUrl('https://x.com/a.jpg').type, 'image');
  assert.ok(SL.classifyUrl('https://x.com/a.m3u8').stream);
  assert.strictEqual(SL.classifyUrl('data:image/svg+xml,<svg/>').type, 'svg');
  assert.strictEqual(SL.classifyUrl('data:image/svg+xml;utf8,<svg viewBox="0 0 96.0675 19.1101"/>').type, 'svg');
  assert.strictEqual(SL.classifyUrl('https://x.com/fonts/ui.woff2').type, 'font');
  assert.strictEqual(SL.classifyUrl('https://x.com/font', 'font').type, 'font');
});

test('isImageUrl handles SVG data URIs correctly', () => {
  assert.strictEqual(SL.isImageUrl('data:image/svg+xml,<svg viewBox="0 0 96 19"/>'), false);
  assert.strictEqual(SL.isImageUrl('https://example.com/icon.svg'), false);
  assert.strictEqual(SL.isImageUrl('https://example.com/photo.jpg'), true);
});

test('expiry reads only instants stated in the URL', () => {
  const now = Date.UTC(2026, 0, 1);
  assert.strictEqual(SL.expiry('https://x.com/a.jpg', now), null);
  const signedOnly = SL.expiry('https://x.com/a.jpg?Signature=abc', now);
  assert.strictEqual(signedOnly.expiresAt, null);
  assert.match(signedOnly.label, /서명·만료 가능/);
  const soon = SL.expiry(`https://x.com/a.mp4?exp=${now / 1000 + 3600}`, now);
  assert.strictEqual(soon.expiresAt, now + 3600000);
  assert.strictEqual(soon.level, 'soon');
  assert.match(soon.label, /곧 만료/);
  const past = SL.expiry(`https://x.com/a.mp4?Expires=${now / 1000 - 60}`, now);
  assert.strictEqual(past.level, 'expired');
  const amz = SL.expiry('https://x.com/a.mp4?X-Amz-Date=20260101T000000Z&X-Amz-Expires=7200&X-Amz-Signature=s', now);
  assert.strictEqual(amz.expiresAt, now + 7200000);
  const oe = SL.expiry(`https://x.com/a.jpg?oh=abc&oe=${((now + 86400000) / 1000).toString(16)}`, now);
  assert.strictEqual(oe.expiresAt, now + 86400000);
});

test('detailFacts shows existing fields and omits absent ones', () => {
  const facts = SL.detailFacts({ width: 1920, height: 1080, quality: '1080p', codec: 'VP9', duration: 3661, audio: false, size: 2048, mime: 'video/webm', confidence: '높음' });
  assert.ok(facts.includes('1920×1080'));
  assert.ok(facts.includes('VP9'));
  assert.ok(facts.includes('길이 1:01:01'));
  assert.ok(facts.includes('소리 없음'));
  assert.deepStrictEqual(SL.detailFacts({ type: 'image' }), []);
  assert.ok(SL.detailFacts({ signed: true })[0].includes('만료'));
});

test('csvText carries codec, duration and expiry columns, empty when unknown', () => {
  const csv = SL.csvText([
    { type: 'video', kind: 'direct', badge: '원본 파일', file: 'v.mp4', url: 'https://x.com/v.mp4?exp=1893456000', width: 1280, height: 720, quality: '720p', codec: 'H.264', duration: 95, audio: true, mime: 'video/mp4', size: 1024, source: '영상 태그', title: '제목' },
    { type: 'image', file: 'a.jpg', url: 'https://x.com/a.jpg' }
  ]);
  const lines = csv.replace(/^\uFEFF/, '').split('\r\n');
  assert.match(lines[0], /코덱/);
  assert.match(lines[0], /만료 경고/);
  assert.match(lines[1], /H\.264/);
  assert.match(lines[1], /1:35/);
  assert.match(lines[1], /2030-01-01T00:00:00\.000Z/);
  assert.ok(!/만료|H\.264/.test(lines[2]));
});

