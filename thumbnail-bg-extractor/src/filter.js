// 1차 화질 필터: 순수 함수 (회색조 픽셀 버퍼 기준). ffmpeg 없이 테스트 가능.
const W = 160, H = 90;      // 움직임/중복 비교용 크기
const BW = 480, BH = 270;   // 선명도 측정용 크기

const LIMITS = {
  blackMean: 18,      // 평균 밝기 이하면 검은 화면
  whiteMean: 238,     // 이상이면 하얀 화면
  flatStd: 6,         // 명암 편차가 이보다 작으면 단색 화면
  blurRatio: 0.4,     // 영상 중앙값 선명도의 40% 미만이면 흐림
  blurAbsMin: 5,
  windowDiff: 12,     // 앞뒤 0.8초 사이 평균 변화량 (전환·큰 움직임)
  stepDiff: 25,       // 인접 프레임 사이 급변 (컷·겹침)
  dupDiff: 7,         // 32x18 축소본 평균 차이가 이보다 작으면 중복
};

function stats(buf) {
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i];
  const mean = sum / buf.length;
  let v = 0;
  for (let i = 0; i < buf.length; i++) { const d = buf[i] - mean; v += d * d; }
  return { mean, std: Math.sqrt(v / buf.length) };
}

// 라플라시안 분산: 클수록 선명
function laplacianVar(buf, w = BW, h = BH) {
  let n = 0, s = 0, s2 = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const l = 4 * buf[i] - buf[i - 1] - buf[i + 1] - buf[i - w] - buf[i + w];
      s += l; s2 += l * l; n++;
    }
  }
  const m = s / n;
  return s2 / n - m * m;
}

function mad(a, b) {
  const n = Math.min(a.length, b.length);
  let s = 0;
  for (let i = 0; i < n; i++) s += Math.abs(a[i] - b[i]);
  return s / n;
}

// 160x90 -> 32x18 서명
function signature(buf) {
  const sw = W / 5, sh = H / 5, out = new Float32Array(sw * sh);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out[Math.floor(y / 5) * sw + Math.floor(x / 5)] += buf[y * W + x] / 25;
  return out;
}

// 후보 하나의 지표. c = { big: Buffer(480x270 gray), win: [Buffer(160x90 gray) ...] }
function metrics(c) {
  const { mean, std } = stats(c.big);
  const lap = laplacianVar(c.big);
  const win = c.win || [];
  let maxStep = 0, d04 = 0;
  for (let i = 1; i < win.length; i++) maxStep = Math.max(maxStep, mad(win[i - 1], win[i]));
  if (win.length > 1) d04 = mad(win[0], win[win.length - 1]);
  const mid = win.length ? win[Math.floor(win.length / 2)] : null;
  const sharp = Math.min(1, Math.log10(1 + lap) / Math.log10(1 + 400));
  const expo = Math.max(0, 1 - Math.abs(mean - 110) / 110);
  const contrast = Math.min(1, std / 60);
  const motionPenalty = Math.min(1, Math.max(d04, maxStep) / 40);
  const q = 0.6 * sharp + 0.2 * expo + 0.2 * contrast - 0.3 * motionPenalty;
  return { mean, std, lap, maxStep, d04, q, sig: mid ? signature(mid) : null };
}

function rejectReason(m, medianLap, L = LIMITS) {
  if (m.mean < L.blackMean) return '검은 화면';
  if (m.mean > L.whiteMean) return '하얀 화면';
  if (m.std < L.flatStd) return '단색 화면';
  if (m.lap < Math.max(L.blurAbsMin, medianLap * L.blurRatio)) return '흐림';
  if (m.d04 > L.windowDiff || m.maxStep > L.stepDiff) return '화면 전환·움직임';
  return null;
}

function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/**
 * 후보 목록을 필터링한다.
 * cands: [{ t, big, win }]  ->  { kept: [{...c, m}] (화질 순), rejected: [{t, reason}] }
 * 통과가 minKeep개 미만이면 전환·움직임·중복으로 걸러진 것 중 화질 좋은 순으로 채운다(검은/흰/흐림은 끝까지 제외).
 */
function filterCandidates(cands, { minKeep = 12, limits = LIMITS } = {}) {
  const ms = cands.map(c => ({ c, m: metrics(c) }));
  const medianLap = median(ms.filter(x => x.m.mean >= limits.blackMean && x.m.mean <= limits.whiteMean).map(x => x.m.lap));
  const rejected = [], passed = [], soft = [], blurry = [];
  for (const x of ms) {
    const r = rejectReason(x.m, medianLap, limits);
    if (!r) passed.push(x);
    else if (r === '화면 전환·움직임') soft.push({ ...x, reason: r });
    else if (r === '흐림') { blurry.push({ ...x, reason: r }); }
    else rejected.push({ t: x.c.t, reason: r });
  }
  const dedup = (list) => {
    const kept = [];
    for (const x of [...list].sort((a, b) => b.m.q - a.m.q)) {
      const dup = kept.some(k => x.m.sig && k.m.sig && mad(x.m.sig, k.m.sig) < limits.dupDiff);
      if (dup) rejected.push({ t: x.c.t, reason: '중복 장면' }); else kept.push(x);
    }
    return kept;
  };
  let kept = dedup(passed);
  if (kept.length < minKeep && soft.length) {
    kept = dedup([...kept, ...soft]);
  } else {
    soft.forEach(s => rejected.push({ t: s.c.t, reason: s.reason }));
  }
  // 정말 부족할 때만(6장 미만) 가장 덜 흐린 프레임으로 채운다
  if (kept.length < 6 && blurry.length) {
    const room = 6 - kept.length;
    const best = dedup([...kept, ...blurry.sort((a, b) => b.m.lap - a.m.lap)]).filter(x => !kept.includes(x)).slice(0, room);
    kept = [...kept, ...best];
    blurry.forEach(b => { if (!kept.includes(b)) rejected.push({ t: b.c.t, reason: '흐림' }); });
  } else blurry.forEach(b => rejected.push({ t: b.c.t, reason: '흐림' }));
  kept.sort((a, b) => b.m.q - a.m.q);
  return { kept: kept.map(x => ({ t: x.c.t, jpg: x.c.jpg, m: x.m, q: x.m.q })), rejected, medianLap };
}

module.exports = { W, H, BW, BH, LIMITS, stats, laplacianVar, mad, signature, metrics, rejectReason, filterCandidates };
