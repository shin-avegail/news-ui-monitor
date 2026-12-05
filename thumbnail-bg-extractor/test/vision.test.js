const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseScores, score } = require('../src/vision/grok.js');
const { rank } = require('../src/select.js');

test('AI 응답에서 점수 목록 파싱 (코드블록·잡담이 섞여도)', () => {
  const r = parseScores('결과:\n```json\n[{"id":2,"score":90,"reason":"청문회장 현장"},{"id":0,"score":"30","reason":"앵커"}]\n```');
  assert.deepEqual(r, [{ id: 2, score: 90, reason: '청문회장 현장' }, { id: 0, score: 30, reason: '앵커' }]);
  assert.throws(() => parseScores('죄송합니다'));
});

test('AI 점수 순으로 정렬, 점수 없는 프레임은 화질 순으로 뒤에', () => {
  const kept = [{ t: 10, q: 0.9 }, { t: 20, q: 0.5 }, { t: 30, q: 0.7 }];
  const r = rank(kept, [{ id: 1, score: 95, reason: '현장' }, { id: 0, score: 40, reason: '스튜디오' }]);
  assert.deepEqual(r.map(x => x.t), [20, 10, 30]);
  assert.equal(r[0].reason, '현장');
  assert.equal(r[2].source, 'quality');
});

test('Responses API 형식으로 축소 이미지+제목만 전송, 키는 Authorization 헤더로만', async () => {
  let seen;
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', d => b += d);
    req.on('end', () => { seen = { url: req.url, auth: req.headers.authorization, body: JSON.parse(b) };
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ output: [{ content: [{ type: 'output_text', text: '[{"id":0,"score":88,"reason":"좋음"}]' }] }] })); });
  }).listen(0);
  const jpg = path.join(os.tmpdir(), 'vtest.jpg'); fs.writeFileSync(jpg, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  try {
    const out = await score({ title: '테스트 제목', frames: [{ id: 0, path: jpg }], apiKey: 'KEY123', baseUrl: `http://127.0.0.1:${srv.address().port}`, model: 'm-test' });
    assert.deepEqual(out, [{ id: 0, score: 88, reason: '좋음' }]);
    assert.equal(seen.url, '/responses');
    assert.equal(seen.auth, 'Bearer KEY123');
    assert.equal(seen.body.model, 'm-test');
    const parts = seen.body.input[0].content;
    assert.ok(parts[0].text.includes('테스트 제목'));
    assert.ok(parts.some(p => p.type === 'input_image' && p.image_url.startsWith('data:image/jpeg;base64,')));
    assert.ok(!JSON.stringify(seen.body).includes('KEY123'));
  } finally { srv.close(); fs.rmSync(jpg, { force: true }); }
});

test('API 오류는 예외 (→ 파이프라인이 화질 기준으로 대체)', async () => {
  const srv = http.createServer((req, res) => { res.statusCode = 401; res.end('bad key'); }).listen(0);
  const jpg = path.join(os.tmpdir(), 'vtest2.jpg'); fs.writeFileSync(jpg, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  try {
    await assert.rejects(score({ title: 't', frames: [{ id: 0, path: jpg }], apiKey: 'K', baseUrl: `http://127.0.0.1:${srv.address().port}`, model: 'm' }), /HTTP 401/);
  } finally { srv.close(); fs.rmSync(jpg, { force: true }); }
});

test('접속 실패는 원인 코드가 보이는 문구로 안내', async () => {
  await assert.rejects(score({ title: 't', frames: [], apiKey: 'K', baseUrl: 'http://127.0.0.1:59999', model: 'm' }), /xAI 서버에 연결하지 못했습니다 \[ECONNREFUSED\]/);
});

test('Gemini: generateContent 형식(키는 헤더, inline_data 이미지, 제목)으로 전송하고 점수 파싱', async () => {
  const gemini = require('../src/vision/gemini.js');
  let seen;
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', d => b += d);
    req.on('end', () => { seen = { url: req.url, key: req.headers['x-goog-api-key'], auth: req.headers.authorization, body: JSON.parse(b) };
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: '[{"id":0,"score":77,"reason":"현장"}]' }] } }] })); });
  }).listen(0);
  const jpg = path.join(os.tmpdir(), 'vtest3.jpg'); fs.writeFileSync(jpg, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  try {
    const out = await gemini.score({ title: '제미나이 제목', frames: [{ id: 0, path: jpg }], apiKey: 'GKEY', baseUrl: `http://127.0.0.1:${srv.address().port}/v1beta`, model: 'm-test' });
    assert.deepEqual(out, [{ id: 0, score: 77, reason: '현장' }]);
    assert.equal(seen.url, '/v1beta/models/m-test:generateContent');
    assert.equal(seen.key, 'GKEY');
    assert.equal(seen.auth, undefined);
    const parts = seen.body.contents[0].parts;
    assert.ok(parts[0].text.includes('제미나이 제목'));
    assert.ok(parts.some(p => p.inline_data && p.inline_data.mime_type === 'image/jpeg' && p.inline_data.data));
    assert.ok(!JSON.stringify(seen.body).includes('GKEY'));
  } finally { srv.close(); fs.rmSync(jpg, { force: true }); }
});

test('Gemini: 오류 응답과 빈 응답은 예외 (→ 화질 기준으로 대체)', async () => {
  const gemini = require('../src/vision/gemini.js');
  let mode = 'err';
  const srv = http.createServer((req, res) => { req.resume(); req.on('end', () => {
    if (mode === 'err') { res.statusCode = 429; return res.end('quota'); }
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ candidates: [] })); }); }).listen(0);
  const jpg = path.join(os.tmpdir(), 'vtest4.jpg'); fs.writeFileSync(jpg, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  const args = () => ({ title: 't', frames: [{ id: 0, path: jpg }], apiKey: 'K', baseUrl: `http://127.0.0.1:${srv.address().port}`, model: 'm' });
  try {
    await assert.rejects(gemini.score(args()), /HTTP 429/);
    mode = 'empty';
    await assert.rejects(gemini.score(args()), /비어 있음/);
  } finally { srv.close(); fs.rmSync(jpg, { force: true }); }
});
