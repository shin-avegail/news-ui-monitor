// xAI Grok 비전 제공자. Responses API (POST {baseUrl}/responses), 이미지는 input_image 로 전달.
// 영상 파일은 보내지 않고, 축소된 프레임(JPEG)과 제목만 보낸다. API 키는 로그에 남기지 않는다.
const fs = require('node:fs');

function buildPrompt(title) {
  return [
    '너는 뉴스 유튜브 썸네일의 "배경 이미지"를 고르는 에디터다.',
    `영상 제목: "${title}"`,
    '아래에 영상에서 뽑은 프레임들이 "프레임 #번호"와 함께 주어진다. 각 프레임에 0~100점을 매겨라.',
    '- 제목에 나온 인물·장소·사건과 관련 있는 현장 화면일수록 높은 점수',
    '- 앵커·스튜디오 화면, 자막·그래픽이 화면을 많이 가리는 장면은 낮은 점수',
    '- 썸네일 제목 글씨를 올릴 수 있게 한쪽에 단순한 영역(여백)이 있는 구도는 가산점',
    '반드시 JSON 배열만 출력하라(설명·코드블록 금지). 형식: [{"id":번호,"score":점수,"reason":"한 줄 선정 이유(한국어, 30자 내외)"}]',
    '모든 프레임을 빠짐없이 포함하라.',
  ].join('\n');
}

function extractText(data) {
  if (typeof data.output_text === 'string') return data.output_text;
  const parts = [];
  for (const item of data.output || []) for (const c of item.content || []) if (typeof c.text === 'string') parts.push(c.text);
  return parts.join('\n');
}

function parseScores(text) {
  const a = text.indexOf('['), b = text.lastIndexOf(']');
  if (a < 0 || b < a) throw new Error('AI 응답에서 점수 목록을 찾지 못함');
  const arr = JSON.parse(text.slice(a, b + 1));
  return arr.filter(x => x && Number.isFinite(+x.id) && Number.isFinite(+x.score))
    .map(x => ({ id: +x.id, score: +x.score, reason: String(x.reason || '').trim() }));
}

async function score({ title, frames, apiKey, baseUrl, model, timeoutMs = 90000 }) {
  const content = [{ type: 'input_text', text: buildPrompt(title) }];
  for (const f of frames) {
    content.push({ type: 'input_text', text: `프레임 #${f.id}` });
    content.push({ type: 'input_image', image_url: 'data:image/jpeg;base64,' + fs.readFileSync(f.path).toString('base64') });
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl}/responses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, input: [{ role: 'user', content }] }),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const body = (await res.text()).slice(0, 200).replace(/\s+/g, ' ');
      throw new Error(`Grok API 오류 (HTTP ${res.status}) ${body}`);
    }
    return parseScores(extractText(await res.json()));
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Grok API 응답 시간 초과');
    if (e.message === 'fetch failed') {
      const c = e.cause && (e.cause.code || e.cause.message) || '원인 불명';
      const hint = /CERT|SSL|TLS|ISSUER/i.test(c) ? ' — 회사/보안 프로그램이 인증서를 바꾸는 네트워크일 수 있음'
        : /ENOTFOUND|EAI_AGAIN/.test(c) ? ' — 인터넷 또는 DNS 문제'
        : /ECONNRESET|ECONNREFUSED|ETIMEDOUT|UND_ERR/.test(c) ? ' — 방화벽·프록시 또는 네트워크 차단일 수 있음' : '';
      throw new Error(`xAI 서버에 연결하지 못했습니다 [${c}]${hint}`);
    }
    throw e;
  } finally { clearTimeout(timer); }
}

module.exports = { score, parseScores, buildPrompt };
