// 2차 선별 결과(AI 점수)와 1차 화질 순서를 합쳐 최종 순위를 만든다.
function rank(kept, aiScores) {
  const byId = new Map((aiScores || []).map(s => [s.id, s]));
  const items = kept.map((k, i) => ({ id: i, t: k.t, q: k.q, ai: byId.get(i) || null }));
  const reasonQ = (it) => `화질 기준 선정 (선명도 ${Math.round(it.q * 100)}점)`;
  const scored = items.filter(x => x.ai).sort((a, b) => b.ai.score - a.ai.score || b.q - a.q);
  const rest = items.filter(x => !x.ai).sort((a, b) => b.q - a.q);
  return [...scored, ...rest].map(x => ({
    t: x.t, source: x.ai ? 'ai' : 'quality',
    score: x.ai ? x.ai.score : null,
    reason: x.ai ? (x.ai.reason || 'AI 선별') : reasonQ(x),
  }));
}
module.exports = { rank };
