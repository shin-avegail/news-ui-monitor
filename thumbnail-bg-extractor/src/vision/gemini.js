// Google Gemini 비전 제공자. REST: POST {baseUrl}/models/{model}:generateContent
// 인증은 x-goog-api-key 헤더, 이미지는 inline_data(base64). 영상 파일은 보내지 않고 축소 JPEG 와 제목만 보낸다.
// API 키는 로그에 남기지 않는다.
const fs = require('node:fs');
const { parseScores, buildPrompt } = require('./grok.js');

function extractText(data) {
  const parts = [];
  for (const c of data.candidates || []) for (const p of (c.content && c.content.parts) || []) if (typeof p.text === 'string') parts.push(p.text);
  return parts.join('\n');
}

async function score({ title, frames, apiKey, baseUrl, model, timeoutMs = 90000 }) {
  const parts = [{ text: buildPrompt(title) }];
  for (const f of frames) {
    parts.push({ text: `프레임 #${f.id}` });
    parts.push({ inline_data: { mime_type: 'image/jpeg', data: fs.readFileSync(f.path).toString('base64') } });
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl}/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({ contents: [{ parts }] }),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const body = (await res.text()).slice(0, 220).replace(/\s+/g, ' ');
      throw new Error(`Gemini API 오류 (HTTP ${res.status}) ${body}`);
    }
    const data = await res.json();
    const text = extractText(data);
    if (!text) throw new Error('Gemini 응답이 비어 있음 (안전 필터 등으로 차단되었을 수 있음)');
    return parseScores(text);
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Gemini API 응답 시간 초과');
    if (e.message === 'fetch failed') {
      const c = e.cause && (e.cause.code || e.cause.message) || '원인 불명';
      const hint = /CERT|SSL|TLS|ISSUER/i.test(c) ? ' — 보안 프로그램이 인증서를 바꾸는 네트워크일 수 있음 (node --use-system-ca server.js)'
        : /ENOTFOUND|EAI_AGAIN/.test(c) ? ' — 인터넷 또는 DNS 문제'
        : /ECONNRESET|ECONNREFUSED|ETIMEDOUT|UND_ERR/.test(c) ? ' — 방화벽·프록시 또는 네트워크 차단일 수 있음' : '';
      throw new Error(`Gemini 서버에 연결하지 못했습니다 [${c}]${hint}`);
    }
    throw e;
  } finally { clearTimeout(timer); }
}

module.exports = { score };
