const test = require('node:test');
const assert = require('node:assert/strict');
const { W, H, BW, BH, filterCandidates, rejectReason, metrics, laplacianVar } = require('../src/filter.js');

// ---- 합성 이미지 도우미 ----
const fill = (w, h, v) => Buffer.alloc(w * h, v);
function pattern(w, h, seed, period = 6) {   // 선명한 블록 무늬 (seed마다 전혀 다른 장면)
  const b = Buffer.alloc(w * h);
  const hash = (x, y) => { let n = (x * 374761393 + y * 668265263 + seed * 2246822519) >>> 0; n = ((n ^ (n >>> 13)) * 1274126177) >>> 0; return (n ^ (n >>> 16)) & 1; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    b[y * w + x] = hash(Math.floor(x / period), Math.floor(y / period)) ? 210 : 45;
  }
  return b;
}
function blur(buf, w, h, r = 4) {            // 박스 블러
  const out = Buffer.alloc(buf.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0, n = 0;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const yy = y + dy, xx = x + dx;
      if (yy >= 0 && yy < h && xx >= 0 && xx < w) { s += buf[yy * w + xx]; n++; }
    }
    out[y * w + x] = s / n;
  }
  return out;
}
const mix = (a, b, k) => Buffer.from(a.map((v, i) => v * (1 - k) + b[i] * k));
// 같은 장면의 정적 5프레임 창 / 장면 seed로 big+small 생성
function scene(t, seed, opts = {}) {
  const big = opts.big || pattern(BW, BH, seed, 12);
  const small = pattern(W, H, seed, 10);
  let win = [small, small, small, small, small];
  if (opts.dissolveTo !== undefined) {
    const other = pattern(W, H, opts.dissolveTo, 10);
    win = [0, 0.25, 0.5, 0.75, 1].map(k => mix(small, other, k));
  }
  return { t, big, win };
}

test('검은 화면·하얀 화면 제외', () => {
  const c = [scene(1, 1), { t: 2, big: fill(BW, BH, 3), win: Array(5).fill(fill(W, H, 3)) }, { t: 3, big: fill(BW, BH, 250), win: Array(5).fill(fill(W, H, 250)) }];
  const { kept, rejected } = filterCandidates(c, { minKeep: 0 });
  assert.deepEqual(kept.map(k => k.t), [1]);
  assert.deepEqual(rejected.map(r => r.reason).sort(), ['검은 화면', '하얀 화면']);
});

test('흐린 프레임은 선명한 프레임보다 낮게/제외', () => {
  const sharps = [1, 2, 3, 5, 6, 7, 8].map(n => scene(n, n));
  const blurry = scene(40, 4, { big: blur(pattern(BW, BH, 4, 12), BW, BH, 8) });
  assert.ok(laplacianVar(sharps[0].big) > 10 * laplacianVar(blurry.big));
  const { kept, rejected } = filterCandidates([...sharps, blurry], { minKeep: 0 });
  assert.ok(!kept.some(k => k.t === 40));
  assert.ok(rejected.some(r => r.t === 40 && r.reason === '흐림'));
});

test('선명한 프레임이 6장 미만이면 덜 흐린 프레임으로 채움 (검은 화면은 제외 유지)', () => {
  const blurry = [4, 5, 6].map(n => scene(n, n, { big: blur(pattern(BW, BH, n, 12), BW, BH, 6) }));
  const black = { t: 99, big: fill(BW, BH, 2), win: Array(5).fill(fill(W, H, 2)) };
  const { kept } = filterCandidates([scene(1, 1), scene(2, 2), ...blurry, black], { minKeep: 0 });
  assert.ok(kept.length >= 3 && kept.length <= 6);
  assert.ok(!kept.some(k => k.t === 99));
});

test('화면 전환(겹침) 중인 프레임 제외', () => {
  const { kept, rejected } = filterCandidates([scene(1, 1), scene(2, 2), scene(3, 3, { dissolveTo: 9 })], { minKeep: 0 });
  assert.deepEqual(kept.map(k => k.t).sort(), [1, 2]);
  assert.ok(rejected.some(r => r.t === 3 && r.reason === '화면 전환·움직임'));
});

test('거의 같은 장면은 하나만 남김', () => {
  const a = scene(1, 5), b = scene(30, 5), c = scene(60, 8);
  const { kept, rejected } = filterCandidates([a, b, c], { minKeep: 0 });
  assert.equal(kept.length, 2);
  assert.equal(rejected.filter(r => r.reason === '중복 장면').length, 1);
});

test('통과 프레임이 부족하면 전환 중 프레임으로 채우되 검은 화면은 끝까지 제외', () => {
  const black = { t: 9, big: fill(BW, BH, 2), win: Array(5).fill(fill(W, H, 2)) };
  const { kept } = filterCandidates([scene(1, 1), scene(2, 2, { dissolveTo: 7 }), black], { minKeep: 12 });
  assert.deepEqual(kept.map(k => k.t).sort(), [1, 2]);
});

test('결과는 화질(q) 높은 순', () => {
  const soft = scene(1, 1, { big: blur(pattern(BW, BH, 1, 12), BW, BH, 1) });
  const sharp = scene(2, 2);
  const { kept } = filterCandidates([soft, sharp], { minKeep: 0 });
  assert.equal(kept[0].t, 2);
});
