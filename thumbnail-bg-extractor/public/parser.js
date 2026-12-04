/* 관리자 화면 복사 텍스트 파싱 + 파일명 번호 추출 (브라우저/Node 공용, UTF-8) */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.NewsParser = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const ID7_LINE = /^\s*(\d{7})\s*$/;

  // 장면 선별용 제목: 끝의 [프로그램 태그] 제거
  function cleanTitle(t) {
    return String(t || '').replace(/\s*\[[^\]]*\]\s*$/, '').trim();
  }

  // "12분5초", "1시간2분3초" -> 초. 인식 불가면 null
  function parseDuration(s) {
    if (!s) return null;
    const h = /(\d+)\s*시간/.exec(s), m = /(\d+)\s*분/.exec(s), sec = /(\d+)\s*초/.exec(s);
    if (!h && !m && !sec) return null;
    return (h ? +h[1] * 3600 : 0) + (m ? +m[1] * 60 : 0) + (sec ? +sec[1] : 0);
  }

  function parsePaste(text) {
    const lines = String(text || '').split(/\r?\n/);
    const records = [];
    let i = 0;
    while (i < lines.length) {
      const m = ID7_LINE.exec(lines[i]);
      if (!m) { i++; continue; }
      const rec = { no: m[1], title: '', cleanTitle: '', durationText: '', durationSec: null, status: 'ok', note: '' };
      const next = lines[i + 1];
      i++;
      if (next === undefined || next.trim() === '' || ID7_LINE.test(next)) {
        rec.status = 'check'; rec.note = '제목 줄이 없음';
        records.push(rec);
        continue;
      }
      i++; // 제목 줄 소비
      let cols = next.split('\t').map(c => c.trim());
      while (cols.length && cols[0] === '') cols.shift();
      if (cols.length < 2 || !cols[1]) {
        rec.status = 'check'; rec.note = '제목 칼럼을 찾지 못함';
      } else {
        rec.title = cols[1];
        rec.cleanTitle = cleanTitle(cols[1]);
        if (!/^\d{6}$/.test(cols[0])) { rec.status = 'check'; rec.note = '내부 ID 형식이 다름'; }
      }
      // 3번째 줄: 길이
      const l3 = lines[i];
      if (l3 !== undefined && !ID7_LINE.test(l3)) {
        i++;
        const cell = l3.split('\t').map(c => c.trim()).find(c => parseDuration(c) !== null);
        if (cell) { rec.durationText = cell; rec.durationSec = parseDuration(cell); }
      }
      if (rec.durationSec === null && rec.status === 'ok') { rec.status = 'check'; rec.note = '영상 길이를 찾지 못함'; }
      records.push(rec);
    }
    return records;
  }

  // 같은 번호는 덮어쓰기. {번호: 레코드} 반환
  function mergeRecords(existing, incoming) {
    const out = Object.assign({}, existing);
    let overwritten = 0;
    for (const r of incoming) { if (out[r.no]) overwritten++; out[r.no] = r; }
    return { map: out, overwritten };
  }

  // 파일명에서 7자리 번호 (앞뒤가 숫자가 아닌 경우만: 8자리 날짜·6자리 ID 제외)
  function extractVideoNumber(filename) {
    const base = String(filename || '').replace(/\.[^./\\]+$/, '');
    const m = /(?<!\d)(\d{7})(?!\d)/.exec(base);
    return m ? m[1] : null;
  }

  function formatDuration(sec) {
    if (sec == null) return '';
    const m = Math.floor(sec / 60), s = sec % 60;
    return `${m}분${s}초`;
  }

  return { parsePaste, mergeRecords, extractVideoNumber, cleanTitle, parseDuration, formatDuration };
});
