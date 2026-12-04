const test = require('node:test');
const assert = require('node:assert/strict');
const { parsePaste, mergeRecords, extractVideoNumber, cleanTitle } = require('../public/parser.js');

const T = '\t';
const rows = [
  ['1435309', '531766', '이 대통령, 김민석·정청래와 7일 靑 만찬…갈등 봉합 여부 주목 [아침&매일경제]', '12분5초'],
  ['1435308', '531765', '장동혁 "지금이 내란" 오세훈·한동훈 "사과"…엇갈린 보수 [아침&매일경제]', '21분10초'],
  ['1435307', '531764', "계엄 2년 '국민 주권의 날'…이 대통령 \"내란 완전한 종식, 반드시 이뤄내겠다\" [아침&매일경제]", '13분6초'],
  ['1435306', '531763', "'특급 예우'받고 평양으로…김정은, 톈진 경제 시찰 후 귀국 [아침&매일경제]", '5분56초'],
  ['1435305', '531762', '젠슨 황, 청문회서 3시간 진땀…트럼프, 젠슨 황 청문회 중 엄호 [아침&매일경제]', '11분53초'],
  ['1435304', '531761', '2026년 12월 4일 매일경제 1면…1년 10개월 만에 서울 집값 떨어졌다 [아침&매일경제]', '3분6초'],
];
function sample() {
  return rows.map(([no, id, title, dur], i) =>
    (i === 0 ? '' : T) + no + '\n' +
    id + T + title + T + T + '보도' + T + '아침 & 매일경제' + T + '20261204 105617' + T + '20261204 0825' + T + '12/04 10:59:54' + T + '\n' +
    dur + T + T + 'Youtube' + T + '메일' + T + T + T + 'Y'
  ).join('\n');
}

test('샘플 6건이 모두 정확히 추출됨', () => {
  const recs = parsePaste(sample());
  assert.equal(recs.length, 6);
  assert.deepEqual(recs.map(r => r.no), rows.map(r => r[0]));
  recs.forEach((r, i) => {
    assert.equal(r.title, rows[i][2]);
    assert.equal(r.durationText, rows[i][3]);
    assert.equal(r.status, 'ok');
  });
  const r = recs.find(x => x.no === '1435305');
  assert.equal(r.title, '젠슨 황, 청문회서 3시간 진땀…트럼프, 젠슨 황 청문회 중 엄호 [아침&매일경제]');
  assert.equal(r.durationSec, 11 * 60 + 53);
  assert.equal(r.cleanTitle, '젠슨 황, 청문회서 3시간 진땀…트럼프, 젠슨 황 청문회 중 엄호');
});

test('6자리 내부 ID·8자리 날짜는 영상 번호로 잡히지 않음', () => {
  const nos = parsePaste(sample()).map(r => r.no);
  for (const bad of ['531765', '531766', '20261204']) assert.ok(!nos.includes(bad));
});

test('CRLF 줄바꿈도 처리', () => {
  assert.equal(parsePaste(sample().replace(/\n/g, '\r\n')).length, 6);
});

test('구조가 깨진 레코드는 건너뛰지 않고 확인 필요로 표시', () => {
  const broken = '1111111\n\t2222222\n333333' + T + '정상 제목 [태그]\n4분1초' + T + 'Youtube';
  const recs = parsePaste(broken);
  assert.equal(recs.length, 2);
  assert.equal(recs[0].no, '1111111');
  assert.equal(recs[0].status, 'check'); // 제목 줄 없이 다음 번호가 시작됨
  assert.equal(recs[1].no, '2222222');
  assert.equal(recs[1].title, '정상 제목 [태그]');
  assert.equal(recs[1].durationSec, 241);
  assert.equal(recs[1].status, 'ok');
});

test('길이 줄이 없으면 확인 필요', () => {
  const recs = parsePaste('1234567\n111111' + T + '제목');
  assert.equal(recs[0].status, 'check');
  assert.equal(recs[0].title, '제목');
});

test('같은 번호 다시 붙여넣으면 덮어쓰기', () => {
  const a = mergeRecords({}, parsePaste(sample()));
  const again = parsePaste('1435305\n531762' + T + '새 제목 [태그]\n1분1초');
  const b = mergeRecords(a.map, again);
  assert.equal(b.overwritten, 1);
  assert.equal(Object.keys(b.map).length, 6);
  assert.equal(b.map['1435305'].cleanTitle, '새 제목');
});

test('제목 끝 태그만 제거', () => {
  assert.equal(cleanTitle('A [B] 중간 [아침&매일경제]'), 'A [B] 중간');
  assert.equal(cleanTitle('태그 없음'), '태그 없음');
});

test('파일명 번호 추출', () => {
  assert.equal(extractVideoNumber('1435305.mp4'), '1435305');
  assert.equal(extractVideoNumber('real_test.mp4'), null);
  assert.equal(extractVideoNumber('real_20261204_101010.mp4'), null);
  assert.equal(extractVideoNumber('영상_1435305_최종.mov'), '1435305');
  assert.equal(extractVideoNumber('531765.mp4'), null);
});
