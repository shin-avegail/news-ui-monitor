const { spawn, execFile } = require('node:child_process');

function run(cmd, args, { timeout = 60000, collectStderr = false } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'ignore', collectStderr ? 'pipe' : 'pipe'] });
    let err = '';
    p.stderr.on('data', d => { err += d; if (err.length > 5e6) err = err.slice(-2e6); });
    const timer = setTimeout(() => { p.kill('SIGKILL'); reject(Object.assign(new Error('시간 초과'), { stderr: err, timeout: true })); }, timeout);
    p.on('error', e => { clearTimeout(timer); reject(e); });
    p.on('close', code => {
      clearTimeout(timer);
      if (code === 0 || collectStderr) resolve(err);
      else reject(Object.assign(new Error(`${cmd} 종료 코드 ${code}`), { stderr: err }));
    });
  });
}

function checkFfmpeg() {
  return new Promise(resolve => {
    execFile('ffmpeg', ['-version'], { timeout: 10000, windowsHide: true }, (e, out) => {
      if (e) return resolve({ ok: false });
      execFile('ffprobe', ['-version'], { timeout: 10000, windowsHide: true }, e2 => resolve({ ok: !e2, version: String(out).split('\n')[0] }));
    });
  });
}

function probe(file) {
  return new Promise((resolve, reject) => {
    execFile('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', file],
      { maxBuffer: 1e7 }, (e, out) => {
        if (e) return reject(new Error('영상 정보를 읽지 못했습니다(지원하지 않는 파일일 수 있음)'));
        try {
          const j = JSON.parse(out);
          const s = (j.streams || [])[0];
          const duration = parseFloat(j.format && j.format.duration);
          if (!s || !(duration > 0)) throw new Error('x');
          resolve({ duration, width: s.width, height: s.height });
        } catch { reject(new Error('영상 정보를 읽지 못했습니다')); }
      });
  });
}

// 키프레임만 디코딩해 장면 전환 시각을 빠르게 찾는다
async function sceneTimes(file, threshold = 0.25) {
  try {
    const err = await run('ffmpeg', ['-hide_banner', '-skip_frame', 'nokey', '-i', file, '-an',
      '-vf', `select='gt(scene,${threshold})',showinfo`, '-f', 'null', '-'], { timeout: 90000, collectStderr: true });
    return [...err.matchAll(/pts_time:([\d.]+)/g)].map(m => parseFloat(m[1]));
  } catch (e) {
    return []; // 실패해도 일정 간격 프레임만으로 진행
  }
}

// 한 시점 주변 1초 창(5프레임)을 분석용으로 추출: 움직임 판단용 160x90 x5, 선명도용 480x270, 비전용 512px JPG
async function analyzeAt(file, t, dir, idx) {
  const start = Math.max(0, t - 0.4);
  const base = `${dir}/c${idx}`;
  const fc = "[0:v]fps=5,split=3[a][b][c];[a]scale=160:90[oa];[b]select='eq(n,2)',scale=480:270[ob];[c]select='eq(n,2)',scale=512:-2[oc]";
  await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-ss', start.toFixed(3), '-t', '1.0', '-i', file, '-an',
    '-filter_complex', fc,
    '-map', '[oa]', '-pix_fmt', 'gray', '-f', 'rawvideo', `${base}_a.gray`,
    '-map', '[ob]', '-frames:v', '1', '-pix_fmt', 'gray', '-f', 'rawvideo', `${base}_b.gray`,
    '-map', '[oc]', '-frames:v', '1', '-q:v', '4', `${base}.jpg`], { timeout: 40000 });
  return { aPath: `${base}_a.gray`, bPath: `${base}_b.gray`, jpg: `${base}.jpg` };
}

module.exports = { run, checkFfmpeg, probe, sceneTimes, analyzeAt };
