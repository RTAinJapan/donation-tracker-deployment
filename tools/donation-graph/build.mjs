#!/usr/bin/env node
// tracker の公開 API から寄付を読み、寄付総額の推移グラフを 1 つの HTML にまとめる。
// 使い方は README.md を参照
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const HERE = dirname(fileURLToPath(import.meta.url));

/** ページ分けされた一覧を順番にすべて読む。読んでいる間に増えた分の重複は id で除く */
export async function fetchAll(url, getJson) {
  const items = new Map();
  let offset = 0;
  let expected = 0;
  for (;;) {
    const pageUrl = new URL(url);
    pageUrl.searchParams.set('offset', offset);
    const page = await getJson(pageUrl);
    if (offset === 0) {
      expected = page.count;
    }
    page.results.forEach(item => items.set(item.id, item));
    offset += page.results.length;
    if (!page.results.length || offset >= page.count) {
      break;
    }
  }
  if (items.size < expected) {
    throw new Error(`${url}: ${expected} 件のうち ${items.size} 件しか読めませんでした`);
  }
  return [...items.values()];
}

/** 寄付を 1 分ごとにまとめ、[開始からの経過分, 累計額] の配列にする */
export function toPoints(donations, start) {
  const sums = new Map();
  donations.forEach(({ timereceived, amount }) => {
    const minute = Math.floor((Date.parse(timereceived) - start) / 60000);
    sums.set(minute, (sums.get(minute) ?? 0) + Number(amount));
  });
  let total = 0;
  return [...sums]
    .sort((a, b) => a[0] - b[0])
    .map(([minute, sum]) => {
      total += sum;
      return [minute, Math.round(total * 100) / 100];
    });
}

/** スケジュールの最後の RTA が終わる時刻（開始からの経過分）。なければ null */
export function scheduleEnd(runs, start) {
  const ends = runs.filter(run => run.order != null && run.endtime).map(run => Date.parse(run.endtime));
  return ends.length ? Math.round((Math.max(...ends) - start) / 60000) : null;
}

async function getJson(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
      if (!response.ok) {
        throw new Error(`${url}: HTTP ${response.status}`);
      }
      return await response.json();
    } catch (error) {
      if (attempt === 3) {
        throw error;
      }
      await new Promise(done => setTimeout(done, 2000 * attempt));
    }
  }
}

async function readCache(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

async function loadEvent(api, event, cacheDir) {
  const start = Date.parse(event.datetime);
  // 総額と件数が前回と同じなら、寄付は読み直さない（終わったイベントは初回だけ読む）
  const key = JSON.stringify([event.datetime, event.donation_total, event.donation_count]);
  const file = join(cacheDir, `${event.id}.json`);
  let cached = await readCache(file);
  if (cached?.key === key) {
    console.log(`${event.name}: 前回から変更なし`);
  } else {
    console.log(`${event.name}: ${event.donation_count} 件を取得中…`);
    const donations = await fetchAll(`${api}events/${event.id}/donations/`, getJson);
    cached = { key, count: donations.length, points: toPoints(donations, start) };
    await mkdir(cacheDir, { recursive: true });
    await writeFile(file, JSON.stringify(cached));
  }
  const runs = await fetchAll(`${api}events/${event.id}/runs/`, getJson);
  return {
    id: event.id,
    name: event.name,
    currency: event.paypalcurrency,
    start: event.datetime,
    end: scheduleEnd(runs, start),
    points: cached.points,
    total: cached.points.at(-1)?.[1] ?? 0,
    count: cached.count,
  };
}

/** データと JS、CSS を埋め込んだ、単独で開ける HTML を作る */
export async function renderPage(data) {
  const [page, css, js] = await Promise.all(
    ['page.html', 'graph.css', 'graph.js'].map(name => readFile(join(HERE, name), 'utf8')),
  );
  // イベント名に </script> などが入っていても HTML が壊れないようにする
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  return page
    .replace('/* graph.css */', () => css)
    .replace('/* data */', () => json)
    .replace('/* graph.js */', () => js);
}

async function main() {
  const { values } = parseArgs({
    options: {
      tracker: { type: 'string', default: process.env.TRACKER_URL || 'https://tracker.rtain.jp' },
      out: { type: 'string', default: join(HERE, 'dist', 'index.html') },
    },
  });
  const api = new URL('api/v2/', values.tracker.replace(/\/*$/, '/')).href;
  const cacheDir = join(HERE, '.cache', new URL(api).host.replace(/[^\w.-]/g, '_'));

  const events = (await fetchAll(`${api}events/?totals`, getJson))
    .filter(event => event.donation_count > 0)
    .sort((a, b) => Date.parse(b.datetime) - Date.parse(a.datetime));
  const loaded = [];
  // tracker に負荷をかけないよう、1 件ずつ順番に読む
  for (const event of events) {
    const data = await loadEvent(api, event, cacheDir);
    if (data.points.length) {
      loaded.push(data);
    }
  }

  const out = resolve(values.out);
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, await renderPage({ generatedAt: new Date().toISOString(), events: loaded }));
  console.log(`${loaded.length} イベントのグラフを書き出しました: ${out}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error.message, error.cause?.message ?? '');
    process.exitCode = 1;
  });
}
