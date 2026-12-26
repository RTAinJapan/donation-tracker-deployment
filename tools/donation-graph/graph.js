// イベントごとの寄付総額の推移グラフ。データは build.mjs が HTML に埋め込む
(function () {
  'use strict';

  const DAY = 24 * 60;
  const MAX_EVENTS = 16;
  const DEFAULT_EVENTS = 8;
  const WIDTH = 1200;
  const PLOT_HEIGHT = 480;
  const SVG = 'http://www.w3.org/2000/svg';
  const FONT = '"Hiragino Sans", "Noto Sans JP", "Noto Sans CJK JP", "Yu Gothic", Meiryo, sans-serif';

  // 並び順は隣り合う色の見分けやすさで決めている。9 本目以降は同じ色の破線にする
  const THEMES = {
    light: {
      surface: '#ffffff',
      text: '#191919',
      muted: '#666666',
      grid: '#e4e4e4',
      series: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
    },
    dark: {
      surface: '#191919',
      text: '#efefef',
      muted: '#9c9c9c',
      grid: '#383838',
      series: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'],
    },
  };

  const byId = id => document.getElementById(id);
  const { generatedAt, events } = JSON.parse(byId('data').textContent);
  events.forEach(event => {
    // 開始からデータ取得までの経過分
    event.now = Math.round((Date.parse(generatedAt) - Date.parse(event.start)) / 60000);
  });
  const listElement = byId('events');
  const rangeElement = byId('range');
  const statusElement = byId('status');
  const chartElement = byId('chart');
  const tableElement = byId('table');
  const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

  const tooltip = document.createElement('div');
  tooltip.id = 'tooltip';
  tooltip.hidden = true;

  // slot は線の色と破線を決める。他のイベントを外しても残りの色は変わらない
  const selected = new Map(); // event id -> slot
  let cursor = null;

  function currentTheme() {
    return darkQuery.matches ? 'dark' : 'light';
  }

  function svgNode(name, attributes, text) {
    const node = document.createElementNS(SVG, name);
    Object.entries(attributes || {}).forEach(([key, value]) => node.setAttribute(key, value));
    if (text != null) {
      node.textContent = text;
    }
    return node;
  }

  function htmlNode(name, text, className) {
    const node = document.createElement(name);
    if (text != null) {
      node.textContent = text;
    }
    if (className) {
      node.className = className;
    }
    return node;
  }

  function lineKey(slot, theme) {
    const svg = svgNode('svg', { width: 24, height: 10, 'aria-hidden': 'true' });
    svg.append(svgNode('line', { x1: 1, x2: 23, y1: 5, y2: 5, ...strokeFor(slot, theme) }));
    return svg;
  }

  function strokeFor(slot, theme) {
    const colors = THEMES[theme].series;
    return {
      stroke: colors[slot % colors.length],
      'stroke-width': 2,
      'stroke-linejoin': 'round',
      'stroke-linecap': 'butt',
      ...(slot >= colors.length ? { 'stroke-dasharray': '6 4' } : {}),
    };
  }

  function formatMoney(value, currency) {
    return new Intl.NumberFormat('ja-JP', { style: 'currency', currency }).format(value);
  }

  function formatAxis(value) {
    return value >= 10000 ? `${(value / 10000).toLocaleString('ja-JP')}万` : value.toLocaleString('ja-JP');
  }

  function formatElapsed(minutes) {
    const abs = Math.abs(minutes);
    const days = Math.floor(abs / DAY);
    const hours = Math.floor((abs % DAY) / 60);
    const rest = String(Math.floor(abs % 60)).padStart(2, '0');
    return `開始${minutes < 0 ? '前' : 'から'} ${days ? `${days}日 ` : ''}${hours}時間${rest}分`;
  }

  // minute の時点までの累計
  function totalAt(points, minute) {
    let low = 0;
    let high = points.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (points[middle][0] <= minute) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    return low ? points[low - 1][1] : 0;
  }

  // 開催期間の終わり。スケジュールがないイベントは最後の寄付まで
  function eventEnd(data) {
    return data.end != null && data.end > 0 ? data.end : Math.max(data.points.at(-1)[0], 1);
  }

  function visibleSeries() {
    return events
      .filter(event => selected.has(event.id))
      .map(event => ({ event, slot: selected.get(event.id), data: event }));
  }

  function lineEnd({ data }, all) {
    const end = all ? Math.max(data.points.at(-1)[0], eventEnd(data)) : eventEnd(data);
    return Math.min(end, Math.max(data.now, 0));
  }

  function niceStep(max, count) {
    const raw = max / count;
    const base = 10 ** Math.floor(Math.log10(raw));
    return [1, 2, 2.5, 5, 10].map(m => m * base).find(step => step >= raw);
  }

  function layout(series) {
    const all = rangeElement.value === 'all';
    const minX = all ? Math.min(0, ...series.map(s => s.data.points[0][0])) : 0;
    const maxX = Math.max(...series.map(s => (all ? lineEnd(s, true) : eventEnd(s.data))), minX + 1);
    const maxTotal = Math.max(...series.map(s => totalAt(s.data.points, lineEnd(s, all))), 1);
    const stepY = niceStep(maxTotal, 6);
    const maxY = Math.ceil(maxTotal / stepY) * stepY;
    const columns = 3;
    const legendHeight = Math.ceil(series.length / columns) * 22;
    const plot = { left: 80, right: WIDTH - 40, top: 56 + legendHeight + 28 };
    plot.bottom = plot.top + PLOT_HEIGHT;
    return {
      all,
      minX,
      maxX,
      stepY,
      maxY,
      columns,
      plot,
      height: plot.bottom + 56,
      x: minute => plot.left + ((minute - minX) / (maxX - minX)) * (plot.right - plot.left),
      y: value => plot.bottom - (value / maxY) * PLOT_HEIGHT,
    };
  }

  function linePath(item, view) {
    const { points } = item.data;
    const end = lineEnd(item, view.all);
    const start = view.all ? Math.min(points[0][0], 0) : 0;
    const vertices = [[start, view.all ? 0 : totalAt(points, 0)]];
    // 横 1px に何点も入るので、同じ位置の点は最後の累計だけ残す
    let lastX = null;
    points.forEach(([minute, total]) => {
      if (minute < start || minute > end || (!view.all && minute === 0)) {
        return;
      }
      const x = Math.round(view.x(minute) * 2);
      if (x === lastX) {
        vertices[vertices.length - 1] = [minute, total];
      } else {
        vertices.push([minute, total]);
      }
      lastX = x;
    });
    vertices.push([end, totalAt(points, end)]);
    return vertices.map(([m, t], i) => `${i ? 'L' : 'M'}${view.x(m).toFixed(1)} ${view.y(t).toFixed(1)}`).join('');
  }

  function buildChart(series, theme) {
    const view = layout(series);
    const { plot } = view;
    const colors = THEMES[theme];
    const currencies = [...new Set(series.map(s => s.data.currency))];
    const svg = svgNode('svg', {
      xmlns: SVG,
      viewBox: `0 0 ${WIDTH} ${view.height}`,
      width: WIDTH,
      height: view.height,
      'font-family': FONT,
      'font-size': 13,
    });
    svg.append(svgNode('rect', { width: WIDTH, height: view.height, fill: colors.surface }));
    svg.append(
      svgNode('text', { x: 24, y: 34, fill: colors.text, 'font-size': 20, 'font-weight': 600 }, '寄付総額の推移'),
    );

    const columnWidth = (WIDTH - 48) / view.columns;
    series.forEach(({ event, slot }, index) => {
      const x = 24 + (index % view.columns) * columnWidth;
      const y = 62 + Math.floor(index / view.columns) * 22;
      const name = [...event.name];
      svg.append(svgNode('line', { x1: x, x2: x + 24, y1: y - 4, y2: y - 4, ...strokeFor(slot, theme) }));
      svg.append(
        svgNode(
          'text',
          { x: x + 32, y, fill: colors.text },
          name.length > 38 ? `${name.slice(0, 37).join('')}…` : event.name,
        ),
      );
    });

    svg.append(svgNode('text', { x: 24, y: plot.top - 14, fill: colors.muted }, `累計額（${currencies.join(' / ')}）`));
    for (let value = 0; value <= view.maxY + view.stepY / 2; value += view.stepY) {
      const y = view.y(value);
      svg.append(svgNode('line', { x1: plot.left, x2: plot.right, y1: y, y2: y, stroke: colors.grid }));
      svg.append(
        svgNode('text', { x: plot.left - 10, y: y + 4, fill: colors.muted, 'text-anchor': 'end' }, formatAxis(value)),
      );
    }

    const span = view.maxX - view.minX;
    const stepX =
      [60, 180, 360, 720, 1, 2, 5, 7, 14, 30, 60, 90, 180, 365, 730]
        .map((step, i) => (i < 4 ? step : step * DAY))
        .find(step => span / step <= 12) || Math.ceil(span / 12 / DAY) * DAY;
    for (let minute = Math.ceil(view.minX / stepX) * stepX; minute <= view.maxX; minute += stepX) {
      const x = view.x(minute);
      const label = stepX < DAY ? `${minute / 60}時間` : `${minute / DAY}日`;
      svg.append(svgNode('line', { x1: x, x2: x, y1: plot.bottom, y2: plot.bottom + 5, stroke: colors.muted }));
      svg.append(
        svgNode(
          'text',
          { x, y: plot.bottom + 21, fill: colors.muted, 'text-anchor': 'middle' },
          minute === 0 ? '開始' : label,
        ),
      );
    }
    svg.append(
      svgNode(
        'text',
        { x: plot.right, y: plot.bottom + 44, fill: colors.muted, 'text-anchor': 'end' },
        'イベント開始からの経過時間',
      ),
    );

    // 左端が 0 円ではない線があるため、開始前の寄付を含むことを書いておく
    if (!view.all) {
      svg.append(
        svgNode('text', { x: plot.left, y: plot.bottom + 44, fill: colors.muted }, '開始前の寄付は開始時点の額に含む'),
      );
    }

    series.forEach(item => {
      svg.append(svgNode('path', { d: linePath(item, view), fill: 'none', ...strokeFor(item.slot, theme) }));
    });
    return { svg, view };
  }

  function attachHover(svg, view, series, theme) {
    const colors = THEMES[theme];
    const { plot } = view;
    const crosshair = svgNode('g', { visibility: 'hidden' });
    const rule = svgNode('line', { y1: plot.top, y2: plot.bottom, stroke: colors.muted });
    const dots = series.map(item =>
      svgNode('circle', {
        r: 4,
        fill: strokeFor(item.slot, theme).stroke,
        stroke: colors.surface,
        'stroke-width': 2,
      }),
    );
    crosshair.append(rule, ...dots);
    svg.append(crosshair);

    function hide() {
      crosshair.setAttribute('visibility', 'hidden');
      tooltip.hidden = true;
    }

    function show(minute) {
      cursor = Math.round(Math.min(view.maxX, Math.max(view.minX, minute)));
      const x = view.x(cursor);
      rule.setAttribute('x1', x);
      rule.setAttribute('x2', x);
      const rows = [];
      series.forEach((item, index) => {
        const inRange = cursor <= lineEnd(item, view.all);
        const total = totalAt(item.data.points, cursor);
        dots[index].setAttribute('visibility', inRange ? 'inherit' : 'hidden');
        dots[index].setAttribute('cx', x);
        dots[index].setAttribute('cy', view.y(total));
        if (inRange) {
          rows.push({ ...item, total });
        }
      });
      rows.sort((a, b) => b.total - a.total);
      tooltip.replaceChildren(htmlNode('div', formatElapsed(cursor)));
      rows.forEach(({ event, slot, data, total }) => {
        const row = htmlNode('div', null, 'row');
        row.append(lineKey(slot, theme), htmlNode('strong', formatMoney(total, data.currency)));
        row.append(htmlNode('span', event.name));
        tooltip.append(row);
      });
      crosshair.setAttribute('visibility', 'visible');
      tooltip.hidden = false;
      const svgBox = svg.getBoundingClientRect();
      const chartBox = chartElement.getBoundingClientRect();
      const scale = svgBox.width / WIDTH;
      const left = x * scale + svgBox.left - chartBox.left;
      const fitsRight = left + 14 + tooltip.offsetWidth <= chartBox.width;
      tooltip.style.left = `${fitsRight ? left + 14 : Math.max(0, left - 14 - tooltip.offsetWidth)}px`;
      tooltip.style.top = `${plot.top * scale}px`;
    }

    svg.addEventListener('pointermove', e => {
      const box = svg.getBoundingClientRect();
      const x = ((e.clientX - box.left) / box.width) * WIDTH;
      const y = ((e.clientY - box.top) / box.height) * view.height;
      if (x < plot.left - 8 || x > plot.right + 8 || y < plot.top || y > plot.bottom) {
        hide();
        return;
      }
      show(view.minX + ((x - plot.left) / (plot.right - plot.left)) * (view.maxX - view.minX));
    });
    svg.addEventListener('pointerleave', hide);
    svg.addEventListener('blur', hide);
    svg.addEventListener('focus', () => svg.matches(':focus-visible') && show(cursor ?? view.minX));
    svg.addEventListener('keydown', e => {
      const direction = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (direction) {
        e.preventDefault();
        show((cursor ?? view.minX) + (direction * (view.maxX - view.minX)) / 100);
      }
    });
  }

  function renderTable(series) {
    const days = Math.min(Math.max(0, ...series.map(s => Math.ceil(eventEnd(s.data) / DAY))), 31);
    const head = htmlNode('tr');
    ['イベント', '開始日'].forEach(text => head.append(htmlNode('th', text)));
    head.append(htmlNode('th', '総額', 'number'), htmlNode('th', '件数', 'number'));
    head.append(htmlNode('th', '開始時点', 'number'));
    for (let day = 1; day <= days; day++) {
      head.append(htmlNode('th', `${day}日`, 'number'));
    }
    const thead = htmlNode('thead');
    thead.append(head);
    const tbody = htmlNode('tbody');
    series.forEach(({ event, data }) => {
      const row = htmlNode('tr');
      row.append(htmlNode('td', event.name), htmlNode('td', data.start.slice(0, 10)));
      row.append(htmlNode('td', formatMoney(data.total, data.currency), 'number'));
      row.append(htmlNode('td', data.count.toLocaleString('ja-JP'), 'number'));
      for (let day = 0; day <= days; day++) {
        const reached = day * DAY <= data.now && (day - 1) * DAY < eventEnd(data);
        const text = reached ? formatMoney(totalAt(data.points, day * DAY), data.currency) : '–';
        row.append(htmlNode('td', text, 'number'));
      }
      tbody.append(row);
    });
    tableElement.replaceChildren(thead, tbody);
  }

  function renderEvents(theme) {
    listElement.querySelectorAll('label').forEach(label => {
      const id = Number(label.dataset.id);
      const box = label.querySelector('input');
      const slot = selected.get(id);
      label.querySelector('svg')?.remove();
      box.checked = slot != null;
      box.disabled = slot == null && selected.size >= MAX_EVENTS;
      if (slot != null) {
        box.after(lineKey(slot, theme));
      }
    });
  }

  function render() {
    const theme = currentTheme();
    const series = visibleSeries();
    renderEvents(theme);

    const messages = [];
    if (new Set(series.map(s => s.data.currency)).size > 1) {
      messages.push('通貨の違うイベントが混ざっています。金額は換算せずに並べています。');
    }
    if (!selected.size) {
      messages.push('イベントを選んでください。');
    }
    statusElement.textContent = messages.join(' ');
    ['png', 'csv'].forEach(id => {
      byId(id).disabled = !series.length;
    });

    renderTable(series);
    tooltip.hidden = true;
    if (!series.length) {
      chartElement.replaceChildren();
      return;
    }
    const { svg, view } = buildChart(series, theme);
    svg.setAttribute('tabindex', '0');
    svg.setAttribute('role', 'img');
    svg.setAttribute(
      'aria-label',
      '寄付総額の推移の折れ線グラフ。左右キーで時点を移動します。値は下の表にもあります。',
    );
    attachHover(svg, view, series, theme);
    const scroll = htmlNode('div', null, 'scroll');
    scroll.append(svg);
    chartElement.replaceChildren(scroll, tooltip);
  }

  function select(event) {
    const used = new Set(selected.values());
    let slot = 0;
    while (used.has(slot)) {
      slot++;
    }
    selected.set(event.id, slot);
  }

  function download(blob, extension) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `donation-graph.${extension}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  }

  function savePng() {
    // 共有しやすいよう、画像は常に明るい配色にする
    const { svg, view } = buildChart(visibleSeries(), 'light');
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = WIDTH * 2;
      canvas.height = view.height * 2;
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(blob => download(blob, 'png'));
    };
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`;
  }

  function saveCsv() {
    const quote = value => `"${String(value).replace(/"/g, '""')}"`;
    const rows = [['イベント', '日時 (UTC)', '開始からの経過分', '累計額', '通貨']];
    visibleSeries().forEach(({ event, data }) => {
      const start = Date.parse(data.start);
      data.points.forEach(([minute, total]) => {
        const time = new Date(start + minute * 60000).toISOString().slice(0, 16).replace('T', ' ');
        rows.push([event.name, time, minute, total, data.currency]);
      });
    });
    // Excel で文字化けしないよう BOM を付ける
    const text = `\ufeff${rows.map(row => row.map(quote).join(',')).join('\r\n')}\r\n`;
    download(new Blob([text], { type: 'text/csv;charset=utf-8' }), 'csv');
  }

  events.forEach(event => {
    const label = htmlNode('label');
    label.dataset.id = event.id;
    const box = htmlNode('input');
    box.type = 'checkbox';
    box.addEventListener('change', () => {
      if (box.checked) {
        select(event);
      } else {
        selected.delete(event.id);
      }
      render();
    });
    label.append(box, htmlNode('span', event.name));
    listElement.append(label);
  });
  events.slice(0, DEFAULT_EVENTS).forEach(select);

  rangeElement.addEventListener('change', render);
  byId('png').addEventListener('click', savePng);
  byId('csv').addEventListener('click', saveCsv);
  darkQuery.addEventListener('change', render);
  byId('generated').textContent = new Date(generatedAt).toLocaleString('ja-JP');
  render();
})();
