'use strict';
const P = window.NewsParser;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const KEY = 'tbe.records.v1';
let records = {};
try { records = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { records = {}; }
const save = () => localStorage.setItem(KEY, JSON.stringify(records));
const mmss = (t) => { const s = Math.floor(t); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
const estSec = (d) => d == null ? '' : `약 ${Math.max(10, Math.round(d * 0.1))}초`; // 10분 영상 ≈ 1분

/* ---------- ① 붙여넣기 / 표 ---------- */
function renderTable() {
  const list = Object.values(records).sort((a, b) => b.no.localeCompare(a.no));
  if (!list.length) { $('#tableWrap').innerHTML = ''; return; }
  $('#tableWrap').innerHTML = `<table><thead><tr><th>번호</th><th>제목</th><th>길이</th><th>예상 처리</th><th>상태</th></tr></thead><tbody>` +
    list.map(r => `<tr class="${r.status === 'check' ? 'check' : ''}"><td>${r.no}</td><td>${esc(r.title) || '<i>(제목 없음)</i>'}</td><td>${esc(r.durationText)}</td><td>${estSec(r.durationSec)}</td><td>${r.status === 'check' ? `<span class="warn">파싱 확인 필요</span><br><small>${esc(r.note)}</small>` : 'OK'}</td></tr>`).join('') + '</tbody></table>';
}
function applyPaste() {
  const text = $('#paste').value;
  if (!text.trim()) return;
  const recs = P.parsePaste(text);
  if (!recs.length) { $('#parseMsg').textContent = '7자리 영상 번호를 찾지 못했습니다. 복사한 내용을 확인해주세요.'; return; }
  const { map, overwritten } = P.mergeRecords(records, recs);
  records = map; save(); renderTable();
  const bad = recs.filter(r => r.status === 'check').length;
  $('#parseMsg').textContent = `${recs.length}건 반영 (덮어쓰기 ${overwritten}건)${bad ? `, 파싱 확인 필요 ${bad}건` : ''}`;
  $('#paste').value = '';
}
$('#paste').addEventListener('paste', () => setTimeout(applyPaste, 0));
$('#parseBtn').onclick = applyPaste;
$('#clearBtn').onclick = () => { if (confirm('표를 모두 비울까요?')) { records = {}; save(); renderTable(); } };

/* ---------- ② 업로드 / 작업 ---------- */
const items = []; // {el, file, no, title, jobId, ...}
const drop = $('#drop');
['dragover', 'dragenter'].forEach(e => drop.addEventListener(e, ev => { ev.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(e => drop.addEventListener(e, ev => { ev.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', ev => addFiles(ev.dataTransfer.files));
$('#file').onchange = ev => { addFiles(ev.target.files); ev.target.value = ''; };
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('drop', e => e.preventDefault());

function addFiles(fileList) {
  for (const f of fileList) {
    if (!/^video\//.test(f.type) && !/\.(mp4|mov|mkv|avi|m4v|webm|ts|mxf|wmv)$/i.test(f.name)) continue;
    const no = P.extractVideoNumber(f.name);
    const rec = no ? records[no] : null;
    const it = { file: f, no: no || '', title: rec ? (rec.cleanTitle || P.cleanTitle(rec.title)) : '', matched: !!(rec && (rec.cleanTitle || rec.title)), stage: 'new', shown: 6 };
    it.el = document.createElement('div'); it.el.className = 'item';
    $('#items').prepend(it.el); items.push(it);
    render(it);
    if (it.matched) startJob(it);
  }
}

function render(it) {
  const j = it.job, stage = it.stage;
  const noLabel = it.no || '번호 없음';
  let head = '';
  if (stage === 'new') {
    head = `<div class="item-head"><b>${esc(it.file.name)}</b><span class="badge ask">${it.no ? `번호 ${it.no} · 목록에서 제목을 찾지 못함` : '파일명에 번호 없음'}</span>
      <input type="text" placeholder="영상 제목을 직접 입력하세요" value="${esc(it.title)}"><button class="go">추출 시작</button></div>`;
  } else {
    head = `<div class="item-head"><h3>${esc(noLabel)} · ${esc(it.title)}</h3><span class="badge ${it.matched ? 'ok' : ''}">${it.matched ? '제목 자동 매칭' : '직접 입력'}</span><span class="grow"></span><button class="ghost rm">닫기·삭제</button></div>`;
  }
  let body = '';
  if (stage === 'uploading') body = `<div class="hint">영상 불러오는 중… ${it.uploadPct || 0}%</div><div class="bar"><i style="width:${it.uploadPct || 0}%"></i></div>`;
  else if (stage === 'processing') {
    const pr = j && j.progress || { done: 0, total: 0 };
    const label = !j ? '대기 중' : j.stage === 'selecting' ? `선별 중 — ${j.message}` : j.stage === 'queued' ? '대기 중' : `추출 중 — ${j.message} ${pr.total ? `(${pr.done}/${pr.total})` : ''}`;
    const pct = j && j.stage === 'selecting' ? 90 : pr.total ? Math.round(pr.done / pr.total * 80) : 5;
    body = `<div class="hint">${esc(label)}</div><div class="bar"><i style="width:${pct}%"></i></div>`;
  } else if (stage === 'error') body = `<div class="banner">처리하지 못했습니다: ${esc(it.error)}</div>`;
  else if (stage === 'done') body = renderResult(it);
  it.el.innerHTML = head + body;
  bind(it);
}

function frameUrl(it, t, extra = '') { return `/api/jobs/${it.job.id}/frame?t=${t.toFixed(2)}${extra}`; }

function renderResult(it) {
  const j = it.job, shown = j.ranked.slice(0, it.shown);
  const banner = j.visionStatus && j.visionStatus !== 'ok' ? `<div class="banner">⚠ ${esc(j.visionNote)}</div>` : '';
  const cards = shown.map((r, i) => `<div class="cand"><img loading="lazy" src="${frameUrl(it, r.t)}" data-t="${r.t}" alt="후보 ${i + 1}">
    <div class="meta"><span class="time">${mmss(r.t)}</span> <small>${r.source === 'ai' ? `AI ${Math.round(r.score)}점` : '화질순'}</small>
    <div class="reason">${esc(r.reason)}</div><a class="btn" href="${frameUrl(it, r.t, '&fmt=png&dl=1')}" download>다운로드</a> <button class="copy ghost" data-t="${r.t}">복사</button></div></div>`).join('');
  const more = it.shown < j.ranked.length ? `<div class="row"><button class="more ghost">후보 더 보기 (${j.ranked.length - it.shown}장 남음)</button></div>` : '';
  const N = Math.min(40, Math.max(10, Math.round(j.duration / 12)));
  const cells = Array.from({ length: N }, (_, i) => { const t = (i + 0.5) * j.duration / N; return `<figure data-t="${t.toFixed(2)}"><img loading="lazy" src="${frameUrl(it, t, '&w=160')}" alt=""><span>${mmss(t)}</span></figure>`; }).join('');
  return `${banner}<div class="grid">${cards}</div>${more}<h3 style="margin-top:14px">전체 타임라인 <small class="hint">(클릭하면 그 장면을 크게 보고 저장)</small></h3><div class="strip">${cells}</div>`;
}

function bind(it) {
  const go = it.el.querySelector('.go');
  if (go) {
    const input = it.el.querySelector('input[type=text]');
    const start = () => { const v = input.value.trim(); if (!v) { input.focus(); return; } it.title = P.cleanTitle(v); startJob(it); };
    go.onclick = start; input.onkeydown = e => { if (e.key === 'Enter') start(); };
  }
  const rm = it.el.querySelector('.rm');
  if (rm) rm.onclick = () => { if (it.job) fetch(`/api/jobs/${it.job.id}`, { method: 'DELETE' }); clearInterval(it.timer); it.el.remove(); };
  const more = it.el.querySelector('.more');
  if (more) more.onclick = () => { it.shown += 6; render(it); };
  it.el.querySelectorAll('.copy').forEach(b => b.onclick = () => copyFrame(it, parseFloat(b.dataset.t), b));
  it.el.querySelectorAll('.cand img').forEach(img => img.onclick = () => openDlg(it, parseFloat(img.dataset.t)));
  it.el.querySelectorAll('.strip figure').forEach(f => f.onclick = () => openDlg(it, parseFloat(f.dataset.t)));
}

function startJob(it) {
  it.stage = 'uploading'; it.uploadPct = 0; render(it);
  const fd = new FormData();
  fd.append('no', it.no); fd.append('title', it.title); fd.append('name', it.file.name); fd.append('video', it.file);
  const xhr = new XMLHttpRequest();
  xhr.open('POST', '/api/jobs');
  xhr.upload.onprogress = e => { if (e.lengthComputable) { it.uploadPct = Math.round(e.loaded / e.total * 100); const i = it.el.querySelector('.bar i'); if (i) i.style.width = it.uploadPct + '%'; } };
  xhr.onerror = () => { it.stage = 'error'; it.error = '서버에 연결하지 못했습니다. 프로그램이 켜져 있는지 확인해주세요.'; render(it); };
  xhr.onload = () => {
    let r = {}; try { r = JSON.parse(xhr.responseText); } catch {}
    if (xhr.status !== 200 || !r.id) { it.stage = 'error'; it.error = r.error || '업로드 실패'; return render(it); }
    it.job = { id: r.id }; it.stage = 'processing'; render(it);
    it.timer = setInterval(() => poll(it), 700);
  };
  xhr.send(fd);
}

async function poll(it) {
  try {
    const j = await (await fetch(`/api/jobs/${it.job.id}`)).json();
    it.job = j;
    if (j.stage === 'done') { clearInterval(it.timer); it.stage = 'done'; }
    else if (j.stage === 'error') { clearInterval(it.timer); it.stage = 'error'; it.error = j.error; }
    render(it);
  } catch { /* 일시 오류는 다음 주기에 재시도 */ }
}

/* ---------- 이미지 복사 (원본 해상도 PNG를 클립보드로) ---------- */
async function copyFrame(it, t, btn) {
  const old = btn.textContent;
  btn.textContent = '복사 중…'; btn.disabled = true;
  try {
    const blob = await (await fetch(frameUrl(it, t, '&fmt=png'))).blob();
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    btn.textContent = '복사됨 ✓';
  } catch { btn.textContent = '복사 실패'; }
  setTimeout(() => { btn.textContent = old; btn.disabled = false; }, 1500);
}

/* ---------- 큰 이미지 보기 / 저장 ---------- */
let cur = null;
const dlg = $('#dlg');
function showDlg() {
  const { it, t } = cur, tt = Math.min(Math.max(0, t), it.job.duration - 0.05);
  cur.t = tt;
  $('#dlgTitle').textContent = `${it.no || ''} ${mmss(tt)}`;
  $('#dlgImg').src = frameUrl(it, tt);
  $('#dlgDown').href = frameUrl(it, tt, '&fmt=png&dl=1');
}
function openDlg(it, t) { cur = { it, t }; showDlg(); if (!dlg.open) dlg.showModal(); }
$('#dlgCopy').onclick = () => copyFrame(cur.it, cur.t, $('#dlgCopy'));
$('#dlgClose').onclick = () => dlg.close();
$('#dlgPrev').onclick = () => { cur.t -= 1; showDlg(); };
$('#dlgNext').onclick = () => { cur.t += 1; showDlg(); };
dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });

/* ---------- 시작 ---------- */
renderTable();
fetch('/api/health').then(r => r.json()).then(h => {
  $('#health').textContent = (h.ffmpeg ? 'ffmpeg 확인됨' : '⚠ ffmpeg 없음 — README 참고') + ' · ' + (h.vision === 'none' ? 'AI 선별 꺼짐' : h.hasKey ? `AI 선별: ${h.vision}` : 'AI 키 없음(화질 기준 6장)');
}).catch(() => {});
