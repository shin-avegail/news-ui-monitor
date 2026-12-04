const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ff = require('./ffmpeg');
const { W, H, BW, BH, filterCandidates } = require('./filter');
const { rank } = require('./select');

function pickCount(duration, cfg) {
  const c = cfg.frames.targetCandidatesPerVideo;
  return Math.max(c.min, Math.min(c.max, Math.round(duration / c.secondsPerFrame)));
}

// 장면 전환 지점(컷 직후 0.7초) + 균등 간격 시점을 합치고 가까운 것은 병합
function buildTimes(duration, scenes, count) {
  const lo = 0.6, hi = Math.max(lo, duration - 0.7);
  const clamp = t => Math.min(hi, Math.max(lo, t));
  let sc = scenes.map(s => clamp(s + 0.7));
  const maxScenes = Math.ceil(count * 0.6);
  if (sc.length > maxScenes) sc = Array.from({ length: maxScenes }, (_, i) => sc[Math.floor(i * sc.length / maxScenes)]);
  const step = duration / count;
  const iv = Array.from({ length: count }, (_, i) => clamp((i + 0.5) * step));
  const all = [...sc.map(t => ({ t, scene: 1 })), ...iv.map(t => ({ t, scene: 0 }))].sort((a, b) => a.t - b.t || b.scene - a.scene);
  const out = [];
  for (const x of all) {
    const last = out[out.length - 1];
    if (last && x.t - last.t < 2) { if (x.scene > last.scene) out[out.length - 1] = x; continue; }
    out.push(x);
  }
  return out.map(x => +x.t.toFixed(2));
}

async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; await fn(items[k], k); }
  }));
}

async function processJob(job, config, provider) {
  const framesDir = path.join(job.dir, 'frames');
  try {
    job.stage = 'extracting'; job.message = '영상 정보 확인 중';
    const info = await ff.probe(job.file);
    Object.assign(job, info);
    job.message = '장면 전환 찾는 중';
    const scenes = await ff.sceneTimes(job.file);
    const count = pickCount(info.duration, config);
    const times = buildTimes(info.duration, scenes, count);
    fs.mkdirSync(framesDir, { recursive: true });
    job.progress = { done: 0, total: times.length }; job.message = '후보 프레임 추출 중';

    const cands = [];
    await pool(times, config.frames.concurrency || 4, async (t, idx) => {
      try {
        const r = await ff.analyzeAt(job.file, t, framesDir, idx);
        const a = fs.readFileSync(r.aPath), b = fs.readFileSync(r.bPath);
        if (b.length === BW * BH && a.length >= W * H * 3 && fs.existsSync(r.jpg)) {
          const n = Math.floor(a.length / (W * H));
          const win = Array.from({ length: n }, (_, k) => a.subarray(k * W * H, (k + 1) * W * H));
          cands.push({ t, big: b, win, jpg: r.jpg });
        }
      } catch { /* 이 시점은 건너뜀 */ }
      job.progress.done++;
    });
    if (!cands.length) throw new Error('프레임을 추출하지 못했습니다');

    job.stage = 'selecting'; job.message = '화질 필터링 중';
    const { kept } = filterCandidates(cands);
    kept.sort((a, b) => a.t - b.t); // id 는 시간순
    const top = kept.slice().sort((a, b) => b.q - a.q).slice(0, config.vision.maxFramesToSend);
    top.sort((a, b) => a.t - b.t);

    let ai = null;
    if (provider.name === 'none') {
      job.visionStatus = 'off'; job.visionNote = 'AI 선별을 사용하지 않도록 설정되어 화질 기준 상위 6장을 보여줍니다.';
    } else if (!provider.hasKey) {
      job.visionStatus = 'no_key'; job.visionNote = 'API 키가 없어 AI 선별 없이 화질 기준 상위 6장을 보여줍니다. (.env 에 키를 넣으면 제목 기반 선별이 켜집니다)';
    } else {
      job.message = '제목에 맞는 장면 선별 중 (AI)';
      try {
        const sent = top.map((k, i) => ({ id: i, path: k.jpg }));
        const res = await provider.score({ title: job.title, frames: sent });
        ai = res.map(r => ({ ...r, id: r.id })); // id 는 top 의 인덱스
        job.visionStatus = 'ok'; job.visionNote = '';
      } catch (e) {
        job.visionStatus = 'failed';
        job.visionNote = `AI 선별에 실패해 화질 기준 상위 6장을 보여줍니다. (${String(e.message).slice(0, 160)})`;
      }
    }
    // rank() 는 kept 배열 위치를 id 로 쓰므로, AI 에 보낸 top 만 대상으로 순위화하고 나머지는 뒤에 붙인다
    const ranked = rank(top, ai);
    const sentTimes = new Set(top.map(k => k.t));
    const others = kept.filter(k => !sentTimes.has(k.t)).sort((a, b) => b.q - a.q)
      .map(k => ({ t: k.t, source: 'quality', score: null, reason: `화질 기준 선정 (선명도 ${Math.round(k.q * 100)}점)` }));
    job.ranked = [...ranked, ...others];
    job.stage = 'done'; job.message = '완료';
  } catch (e) {
    job.stage = 'error'; job.error = e.message || String(e);
  } finally {
    fs.rmSync(framesDir, { recursive: true, force: true }); // 임시 추출 프레임 자동 삭제
  }
}

module.exports = { processJob, buildTimes, pickCount };
