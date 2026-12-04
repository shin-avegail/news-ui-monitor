const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

try { process.loadEnvFile(path.join(__dirname, '.env')); } catch { /* .env 없으면 AI 없이 동작 */ }

const express = require('express');
const multer = require('multer');
const ff = require('./src/ffmpeg');
const { loadProvider } = require('./src/vision');
const { processJob } = require('./src/pipeline');
const { cleanTitle } = require('./public/parser.js');

const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
const provider = loadProvider(config);
const TMP = path.join(os.tmpdir(), 'thumbnail-bg-extractor');
fs.rmSync(TMP, { recursive: true, force: true }); // 이전 실행 찌꺼기 정리 (이 프로그램의 임시 폴더만)
fs.mkdirSync(TMP, { recursive: true });

const jobs = new Map();
let queue = Promise.resolve();

const app = express();
app.use(express.static(path.join(__dirname, 'public')));

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => { const d = path.join(TMP, req.jobId); fs.mkdirSync(d, { recursive: true }); cb(null, d); },
    filename: (req, file, cb) => cb(null, 'video' + (path.extname(file.originalname).replace(/[^.\w]/g, '') || '.mp4')),
  }),
});

app.get('/api/health', async (req, res) => {
  const f = await ff.checkFfmpeg();
  res.json({ ffmpeg: f.ok, vision: provider.name, hasKey: provider.name === 'none' ? false : !!provider.hasKey });
});

app.post('/api/jobs', (req, res, next) => { req.jobId = crypto.randomUUID(); next(); }, upload.single('video'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: '파일이 없습니다' });
  const b = req.body || {};
  const job = {
    id: req.jobId, dir: path.join(TMP, req.jobId), file: req.file.path,
    no: /^\d{7}$/.test(b.no || '') ? b.no : '', title: cleanTitle(b.title || ''), rawTitle: b.title || '',
    name: b.name || '', stage: 'queued', message: '대기 중', progress: { done: 0, total: 0 }, ranked: [],
  };
  jobs.set(job.id, job);
  queue = queue.then(() => processJob(job, config, provider)).catch(() => {});
  res.json({ id: job.id });
});

const publicJob = j => ({
  id: j.id, no: j.no, title: j.title, stage: j.stage, message: j.message, progress: j.progress,
  duration: j.duration, width: j.width, height: j.height, ranked: j.stage === 'done' ? j.ranked : [],
  visionStatus: j.visionStatus, visionNote: j.visionNote, error: j.error,
});
app.get('/api/jobs/:id', (req, res) => {
  const j = jobs.get(req.params.id);
  j ? res.json(publicJob(j)) : res.status(404).json({ error: '작업을 찾을 수 없습니다' });
});

app.delete('/api/jobs/:id', (req, res) => {
  const j = jobs.get(req.params.id);
  if (j) { fs.rmSync(j.dir, { recursive: true, force: true }); jobs.delete(j.id); }
  res.json({ ok: true });
});

// 영상의 한 시점을 원본 해상도(또는 w 폭)로 꺼낸다. dl=1 이면 번호_03m42s.png 로 다운로드.
app.get('/api/jobs/:id/frame', (req, res) => {
  const j = jobs.get(req.params.id);
  if (!j) return res.status(404).end();
  const dur = j.duration || 0;
  const t = Math.min(Math.max(0, parseFloat(req.query.t) || 0), Math.max(0, dur - 0.05));
  const png = req.query.fmt === 'png';
  const w = parseInt(req.query.w, 10);
  const args = ['-hide_banner', '-loglevel', 'error', '-ss', t.toFixed(3), '-i', j.file, '-an', '-frames:v', '1'];
  if (w > 0 && w < 4000) args.push('-vf', `scale=${w}:-2`);
  args.push('-f', 'image2pipe', '-vcodec', png ? 'png' : 'mjpeg');
  if (!png) args.push('-q:v', '2');
  args.push('pipe:1');
  res.setHeader('Content-Type', png ? 'image/png' : 'image/jpeg');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  if (req.query.dl) {
    const s = Math.floor(t), name = `${j.no || path.parse(j.name || 'video').name}_${String(Math.floor(s / 60)).padStart(2, '0')}m${String(s % 60).padStart(2, '0')}s.png`;
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
  }
  const p = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'ignore'] });
  p.stdout.pipe(res);
  p.on('error', () => res.destroyed || res.status(500).end());
  res.on('close', () => p.kill('SIGKILL'));
});

const cleanup = () => { fs.rmSync(TMP, { recursive: true, force: true }); process.exit(0); };
process.on('SIGINT', cleanup); process.on('SIGTERM', cleanup);

const PORT = process.env.PORT || 3000;
const server = app.listen(PORT, '127.0.0.1', () => {
  console.log(`\n썸네일 배경 후보 추출기 실행 중 → http://localhost:${PORT}`);
  console.log(provider.name === 'none' ? 'AI 선별: 사용 안 함' : provider.hasKey ? `AI 선별: ${provider.name} 사용` : 'AI 선별: API 키 없음 → 화질 기준 6장으로 동작');
  ff.checkFfmpeg().then(f => {
    console.log(f.ok ? `ffmpeg 확인됨: ${f.version}` : '⚠ ffmpeg 를 찾지 못했습니다. README.md 의 "ffmpeg 설치" 를 먼저 따라 해주세요. (설치 후 PowerShell 을 새로 열어야 합니다)');
  });
});
server.on('error', e => {
  console.log(e.code === 'EADDRINUSE' ? `⚠ ${PORT} 포트를 다른 프로그램이 쓰고 있습니다. 이전에 켜둔 창을 닫거나 .env 에 PORT=3001 을 추가하세요.` : `⚠ 서버를 시작하지 못했습니다: ${e.message}`);
  process.exit(1);
});
