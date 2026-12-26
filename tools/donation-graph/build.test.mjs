import assert from 'node:assert/strict';
import { test } from 'node:test';

import { fetchAll, planEvent, renderPage, scheduleEnd, toPoints } from './build.mjs';

const start = Date.parse('2026-12-26T12:00:00+09:00');

test('寄付を 1 分ごとの累計にまとめる', () => {
  const donations = [
    { timereceived: '2026-12-26T13:30:00+09:00', amount: 20 },
    { timereceived: '2026-12-26T12:10:40+09:00', amount: 7 },
    { timereceived: '2026-12-26T12:10:20+09:00', amount: '5.00' },
    { timereceived: '2026-12-26T02:30:00Z', amount: 10 },
  ];
  assert.deepEqual(toPoints(donations, start), [
    [-30, 10],
    [10, 22],
    [90, 42],
  ]);
});

test('開催期間の終わりは、順番の決まった RTA だけで決める', () => {
  const runs = [
    { order: 1, endtime: '2026-12-26T13:00:00+09:00' },
    { order: null, endtime: '2026-12-30T13:00:00+09:00' },
    { order: 2, endtime: null },
  ];
  assert.equal(scheduleEnd(runs, start), 60);
  assert.equal(scheduleEnd([], start), null);
});

test('取得中に寄付が増えてページがずれても、重複なく全件読む', async () => {
  let rows = [4, 3, 2, 1].map(id => ({ id }));
  const getJson = async url => {
    const offset = Number(url.searchParams.get('offset'));
    const page = { count: rows.length, results: rows.slice(offset, offset + 2) };
    if (offset === 0) {
      rows = [{ id: 5 }, ...rows];
    }
    return page;
  };
  const items = await fetchAll('https://example.com/?totals', getJson);
  assert.deepEqual(
    items.map(item => item.id),
    [4, 3, 2, 1],
  );
});

test('件数が足りなければエラーにする', async () => {
  const getJson = async url => ({ count: 2, results: url.searchParams.get('offset') === '0' ? [{ id: 1 }] : [] });
  await assert.rejects(fetchAll('https://example.com/', getJson), /2 件のうち 1 件/);
});

test('イベント名の HTML を埋め込みデータの外に出さない', async () => {
  const html = await renderPage({ generatedAt: '', events: [{ name: '</script><b>$&' }] });
  assert.ok(!html.includes('</script><b>'));
  assert.ok(html.includes('\\u003c/script>\\u003cb>$&'));
});

test('変わっていないイベントは読み直さない', () => {
  const event = { datetime: 'x', donation_total: 100, donation_count: 1200, archived: true };
  const first = planEvent(event, null);
  assert.equal(first.requests, 4);
  assert.equal(planEvent(event, { key: first.key, archived: true }).requests, 0);
  // 開催中はスケジュールだけ読み直す。アーカイブされた直後にも 1 回読む
  assert.equal(planEvent({ ...event, archived: false }, { key: first.key, archived: false }).requests, 1);
  assert.equal(planEvent(event, { key: first.key, archived: false }).requests, 1);
  assert.equal(planEvent({ ...event, donation_count: 1201 }, { key: first.key, archived: true }).requests, 4);
});
