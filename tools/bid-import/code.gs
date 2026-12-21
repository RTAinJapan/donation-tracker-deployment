/**
 * 寄付額投票をスプレッドシートから tracker に投入する Apps Script
 *
 * 使い方は README.md を参照。
 * スクリプトプロパティ:
 *   TRACKER_URL       例: https://tracker.rtain.jp （/api/v2 の手前まで）
 *   TRACKER_USER      取り込み専用ユーザーのユーザー名
 *   TRACKER_PASSWORD  そのパスワード
 *   SHEET_NAME        （任意）対象シート名。省略時は開いているシート
 *   HEADER_ROW        （任意）見出し行の行番号。省略時は 1。これより上の行は読まない
 */

var COLUMNS = {
  run: 'ゲーム - カテゴリ',
  type: '採用要否',
  options: '選択肢（改行区切り）',
  optionDescriptions: '選択肢説明（改行区切り）',
  name: 'Name',
  description: 'Description',
  shortDescription: 'Short description',
  // この 2 列はなければスクリプトが見出し行の末尾に追加する
  trackerId: 'tracker ID',
  result: '取り込み結果',
};

// 採用要否 -> 取り込み方。これ以外の値（空欄など）の行は対象外
var TYPES = {
  '選択肢': 'choice', // 親の投票 + 選択肢
  '自由入力': 'freeform', // 寄付者が自由入力できる親の投票（選択肢があれば子も作る）
  '目標額': 'goal', // 目標額形式の投票 1 件（目標額は tracker の管理画面で設定）
};

var STATE = 'HIDDEN'; // 作成する投票の状態。公開は tracker の管理画面で行う

var LIMITS = { name: 64, description: 1024, shortDescription: 256 };

// ---------------------------------------------------------------- メニュー

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('tracker')
    .addItem('接続テスト', 'menuTestConnection')
    .addItem('チェックのみ（送信しない）', 'menuCheck')
    .addItem('tracker に投入', 'menuImport')
    .addToUi();
}

function menuTestConnection() {
  var me = trackerClient_().get('/api/v2/me/');
  var needed = ['tracker.add_bid', 'tracker.top_level_bid', 'tracker.view_bid'];
  var missing = needed.filter(function (p) {
    return me.permissions.indexOf(p) < 0;
  });
  SpreadsheetApp.getUi().alert(
    me.username +
      ' で接続できました。' +
      (missing.length ? '\n足りない権限: ' + missing.join(', ') : '\n必要な権限はそろっています。')
  );
}

function menuCheck() {
  var sheet = targetSheet_();
  var result = runImport(sheetAdapter_(sheet), trackerClient_(), {
    dryRun: true,
    headerRow: headerRow_(),
  });
  SpreadsheetApp.getUi().alert(result.summary);
}

function menuImport() {
  var ui = SpreadsheetApp.getUi();
  var sheet = targetSheet_();
  if (
    ui.alert(
      'シート「' + sheet.getName() + '」の投票を tracker に投入します。よろしいですか？',
      ui.ButtonSet.OK_CANCEL
    ) !== ui.Button.OK
  ) {
    return;
  }
  var result = runImport(sheetAdapter_(sheet), trackerClient_(), {
    dryRun: false,
    headerRow: headerRow_(),
  });
  ui.alert(result.summary);
}

function targetSheet_() {
  var name = PropertiesService.getScriptProperties().getProperty('SHEET_NAME');
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = name ? ss.getSheetByName(name) : ss.getActiveSheet();
  if (!sheet) throw new Error('シート「' + name + '」が見つかりません');
  return sheet;
}

function headerRow_() {
  var value = PropertiesService.getScriptProperties().getProperty('HEADER_ROW');
  if (!value) return 1;
  var row = parseInt(value, 10);
  if (!(row >= 1) || String(row) !== String(value).trim()) {
    throw new Error('スクリプトプロパティ HEADER_ROW は 1 以上の行番号にしてください: ' + value);
  }
  return row;
}

// ---------------------------------------------------------------- 本体

/**
 * sheet: { values(): any[][], ensureColumn(rowIndex, header): colIndex, write(rowIndex, colIndex, value) }
 *   rowIndex / colIndex は 0 始まり（values() はシートの 1 行目・A 列から）
 * opts: { dryRun: boolean, headerRow: 見出し行の行番号（1 始まり、省略時 1） }
 * client: { get(path), post(path, body) } 失敗時は例外（.trackerErrors にサーバーのエラー）
 */
function runImport(sheet, client, opts) {
  var values = sheet.values();
  var headerIndex = (opts.headerRow || 1) - 1;
  if (headerIndex >= values.length) {
    throw new Error((headerIndex + 1) + ' 行目（見出し行）にデータがありません');
  }
  var header = values[headerIndex].map(function (h) {
    return String(h).trim();
  });
  var col = {};
  ['run', 'type', 'name'].forEach(function (key) {
    col[key] = header.indexOf(COLUMNS[key]);
    if (col[key] < 0) {
      throw new Error(
        (headerIndex + 1) + ' 行目（見出し行）に列「' + COLUMNS[key] + '」が見つかりません'
      );
    }
  });
  ['options', 'optionDescriptions', 'description', 'shortDescription'].forEach(function (key) {
    col[key] = header.indexOf(COLUMNS[key]);
  });
  col.trackerId = header.indexOf(COLUMNS.trackerId);
  col.result = header.indexOf(COLUMNS.result);

  // 1. 全行を検証。1 行でも駄目なら何も送らない
  var rows = [];
  var errors = [];
  var skipped = 0;
  for (var i = headerIndex + 1; i < values.length; i++) {
    var row = parseRow_(values[i], col, i + 1);
    if (row === null) continue;
    if (row.skip) {
      skipped++;
      continue;
    }
    if (row.errors.length) {
      errors.push(row.line + ' 行目: ' + row.errors.join(' / '));
    }
    rows.push(row);
  }

  // ラン ID がサーバーにあるかも確認する
  var runNames = {};
  rows.forEach(function (row) {
    if (row.runId == null || row.runId in runNames) return;
    try {
      runNames[row.runId] = client.get('/api/v2/runs/' + row.runId + '/').name;
    } catch (e) {
      if (e.status !== 404) throw e;
      runNames[row.runId] = null;
    }
  });
  rows.forEach(function (row) {
    if (row.runId != null && runNames[row.runId] === null) {
      errors.push(row.line + ' 行目: ラン ID ' + row.runId + ' が tracker にありません');
    }
  });

  if (errors.length) {
    errors.sort(function (a, b) {
      return parseInt(a, 10) - parseInt(b, 10);
    });
    return {
      ok: false,
      summary:
        errors.length + ' 件の問題があるため、何も送っていません。\n\n' + errors.join('\n'),
    };
  }

  var plan = rows.map(function (row) {
    return (
      row.line +
      ' 行目: ' +
      runNames[row.runId] +
      ' / ' +
      row.name +
      '（' +
      row.typeName +
      (row.options.length ? '、選択肢 ' + row.options.length + ' 個' : '') +
      '）' +
      (row.trackerId ? ' ※作成済み、足りない選択肢のみ追加' : '')
    );
  });
  if (opts.dryRun) {
    return {
      ok: true,
      summary:
        '問題はありません。投入すると次の ' +
        rows.length +
        ' 件を処理します（対象外 ' +
        skipped +
        ' 行）。\n\n' +
        plan.join('\n'),
    };
  }

  // 2. 送信。行ごとに結果をシートへ書き戻す
  if (col.trackerId < 0) col.trackerId = sheet.ensureColumn(headerIndex, COLUMNS.trackerId);
  if (col.result < 0) col.result = sheet.ensureColumn(headerIndex, COLUMNS.result);
  var created = 0;
  var failed = [];
  rows.forEach(function (row) {
    try {
      var r = importRow_(client, row);
      sheet.write(row.index, col.trackerId, r.parentId);
      sheet.write(row.index, col.result, r.message);
      if (r.created) created++;
    } catch (e) {
      var message = 'エラー: ' + describeError_(e);
      if (e.parentId) sheet.write(row.index, col.trackerId, e.parentId);
      sheet.write(row.index, col.result, message);
      failed.push(row.line + ' 行目: ' + message);
    }
  });
  return {
    ok: failed.length === 0,
    summary:
      rows.length +
      ' 件を処理しました（新規作成 ' +
      created +
      ' 件、失敗 ' +
      failed.length +
      ' 件）。' +
      (failed.length
        ? '\n失敗した行は、直してからもう一度「tracker に投入」を実行してください。\n\n' +
          failed.join('\n')
        : ''),
  };
}

function parseRow_(cells, col, line) {
  var get = function (key) {
    return col[key] >= 0 && cells[col[key]] != null ? String(cells[col[key]]).trim() : '';
  };
  var typeName = get('type');
  var kind = TYPES[typeName];
  if (!kind) {
    var nonEmpty = cells.some(function (c) {
      return String(c).trim() !== '';
    });
    return nonEmpty ? { skip: true } : null;
  }
  var row = {
    index: line - 1,
    line: line,
    kind: kind,
    typeName: typeName,
    name: get('name'),
    description: get('description'),
    shortDescription: get('shortDescription'),
    options: splitLines_(get('options')),
    // 選択肢説明は行の位置で選択肢と対応させる（n 行目 = n 個目の選択肢の説明、空行は説明なし）
    optionDescriptions: splitLinesKeepEmpty_(
      col.optionDescriptions >= 0 ? cells[col.optionDescriptions] : ''
    ),
    trackerId: get('trackerId') ? parseInt(get('trackerId'), 10) : null,
    runId: null,
    errors: [],
  };
  var m = /(?:^|\s)-\s*(\d+)\s*$/.exec(get('run'));
  if (m) row.runId = parseInt(m[1], 10);
  else row.errors.push('「' + COLUMNS.run + '」の末尾からラン ID が読み取れません');

  if (!row.name) row.errors.push('Name が空です');
  checkLength_(row, row.name, LIMITS.name, 'Name');
  checkLength_(row, row.description, LIMITS.description, 'Description');
  checkLength_(row, row.shortDescription, LIMITS.shortDescription, 'Short description');
  if (kind === 'choice' && row.options.length === 0) row.errors.push('選択肢が空です');
  if (kind === 'goal' && row.options.length) {
    row.errors.push('目標額の投票に選択肢は付けられません');
  }
  row.optionDescriptions.forEach(function (d, i) {
    if (d && i >= row.options.length) {
      row.errors.push(
        '選択肢説明の ' + (i + 1) + ' 行目に対応する選択肢がありません（選択肢は ' +
          row.options.length + ' 個）'
      );
    }
  });
  row.options.forEach(function (o) {
    checkLength_(row, o, LIMITS.name, '選択肢「' + o + '」');
  });
  row.optionDescriptions.forEach(function (d, i) {
    checkLength_(row, d, LIMITS.description, '選択肢説明の ' + (i + 1) + ' 行目');
  });
  var lower = row.options.map(function (o) {
    return o.toLowerCase();
  });
  if (
    lower.some(function (o, i) {
      return lower.indexOf(o) !== i;
    })
  ) {
    row.errors.push('同じ名前の選択肢があります');
  }
  return row;
}

function importRow_(client, row) {
  var created = false;
  var parentId = row.trackerId;
  if (!parentId) {
    // 前回、作成はできたがシートへの書き戻しに失敗した場合に備えて、同名の投票を探す
    var existing = listAll_(client, '/api/v2/bids/feed_all/?level=0&run=' + row.runId).filter(
      function (b) {
        return b.name.toLowerCase() === row.name.toLowerCase();
      }
    );
    if (existing.length) {
      parentId = existing[0].id;
    } else {
      parentId = client.post('/api/v2/bids/', {
        speedrun: row.runId,
        name: row.name,
        description: row.description,
        shortdescription: row.shortDescription,
        state: STATE,
        istarget: row.kind === 'goal',
        allowuseroptions: row.kind === 'freeform',
      }).id;
      created = true;
    }
  }

  var added = 0;
  if (row.options.length) {
    var have = listAll_(client, '/api/v2/bids/feed_all/?parent=' + parentId).map(function (b) {
      return b.name.toLowerCase();
    });
    for (var i = 0; i < row.options.length; i++) {
      if (have.indexOf(row.options[i].toLowerCase()) >= 0) continue;
      try {
        client.post('/api/v2/bids/', {
          parent: parentId,
          name: row.options[i],
          description: row.optionDescriptions[i] || '',
          state: STATE,
          istarget: true,
        });
      } catch (e) {
        e.parentId = parentId;
        e.message = '選択肢「' + row.options[i] + '」: ' + describeError_(e);
        e.trackerErrors = null;
        throw e;
      }
      added++;
    }
  }
  var message = created
    ? '作成しました' + (added ? '（選択肢 ' + added + ' 個）' : '')
    : added
      ? '選択肢を ' + added + ' 個追加しました'
      : '作成済み（変更なし）';
  return { parentId: parentId, created: created, message: message };
}

function listAll_(client, path) {
  var results = [];
  var page = client.get(path);
  results = results.concat(page.results);
  while (page.next) {
    page = client.get(page.next);
    results = results.concat(page.results);
  }
  return results;
}

function splitLines_(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map(function (s) {
      return s.trim();
    })
    .filter(function (s) {
      return s !== '';
    });
}

function splitLinesKeepEmpty_(text) {
  var lines = String(text || '')
    .split(/\r?\n/)
    .map(function (s) {
      return s.trim();
    });
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function checkLength_(row, text, limit, label) {
  if (text.length > limit) {
    row.errors.push(label + ' が長すぎます（' + text.length + ' / ' + limit + ' 文字）');
  }
}

function describeError_(e) {
  if (e.trackerErrors) {
    var errs = e.trackerErrors;
    if (typeof errs === 'object' && !Array.isArray(errs)) {
      return Object.keys(errs)
        .map(function (k) {
          return k + ': ' + [].concat(errs[k]).join(' ');
        })
        .join(' / ');
    }
    return JSON.stringify(errs);
  }
  return e.message || String(e);
}

// ---------------------------------------------------------------- Apps Script 依存部分

function trackerClient_() {
  var props = PropertiesService.getScriptProperties();
  var base = (props.getProperty('TRACKER_URL') || '').replace(/\/+$/, '');
  var user = props.getProperty('TRACKER_USER');
  var password = props.getProperty('TRACKER_PASSWORD');
  if (!base || !user || !password) {
    throw new Error(
      'スクリプトプロパティ TRACKER_URL / TRACKER_USER / TRACKER_PASSWORD を設定してください'
    );
  }
  var headers = {
    Authorization: 'Basic ' + Utilities.base64Encode(user + ':' + password, Utilities.Charset.UTF_8),
  };
  function request(method, path, body) {
    // ページ送りの next は http:// の絶対 URL で返ることがあるので、TRACKER_URL の
    // スキームとホストに置き換える
    var origin = /^https?:\/\/[^\/]+/.exec(base)[0];
    var url = /^https?:\/\//.test(path) ? path.replace(/^https?:\/\/[^\/]+/, origin) : base + path;
    var options = { method: method, headers: headers, muteHttpExceptions: true };
    if (body !== undefined) {
      options.contentType = 'application/json';
      options.payload = JSON.stringify(body);
    }
    var res = UrlFetchApp.fetch(url, options);
    var code = res.getResponseCode();
    var text = res.getContentText('UTF-8');
    var data = null;
    try {
      data = JSON.parse(text);
    } catch (e) {
      // HTML などのエラーページ
    }
    if (code < 200 || code >= 300) {
      var detail = data && data.detail ? ': ' + data.detail : data ? '' : ': ' + text.slice(0, 200);
      var err = new Error('HTTP ' + code + detail);
      err.status = code;
      err.trackerErrors = data;
      throw err;
    }
    return data;
  }
  return {
    get: function (path) {
      return request('get', path);
    },
    post: function (path, body) {
      return request('post', path, body);
    },
  };
}

function sheetAdapter_(sheet) {
  return {
    values: function () {
      return sheet.getDataRange().getDisplayValues();
    },
    ensureColumn: function (rowIndex, header) {
      var col = sheet.getLastColumn() + 1;
      sheet.getRange(rowIndex + 1, col).setValue(header);
      return col - 1;
    },
    write: function (rowIndex, colIndex, value) {
      sheet.getRange(rowIndex + 1, colIndex + 1).setValue(value);
    },
  };
}
