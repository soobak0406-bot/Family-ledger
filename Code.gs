/**
 * ============================================================
 *  우리집가계부❤️ — 구글 시트(Apps Script) 저장소 코드
 *  GitHub Pages 웹 가계부(web-ledger/index.html)와 짝을 이루는 서버예요.
 * ============================================================
 *
 *  [처음 한 번만 하면 되는 순서]
 *  1. 구글 시트를 새로 만든다. (이름은 아무거나, 예: 우리집가계부)
 *  2. 그 시트에서 상단 메뉴 [확장 프로그램] → [Apps Script] 를 연다.
 *  3. 기본으로 들어 있는 코드를 전부 지우고, 이 파일(Code.gs) 전체를 붙여넣는다.
 *  4. 바로 아래 FAMILY_PIN 의 '여기에_4자리_숫자' 부분을 우리 가족만 아는
 *     숫자 4개로 바꾼다. 예) const FAMILY_PIN = '4821';
 *     ★ 기본값 그대로는 동작하지 않아요. 꼭 4자리 숫자로 바꿔 주세요.
 *  5. 저장(💾) → 오른쪽 위 [배포] → [새 배포]
 *       · 유형 선택(⚙) → '웹 앱'
 *       · 설명: 가계부 (아무거나)
 *       · 다음 사용자로 실행: '나'
 *       · 액세스 권한이 있는 사용자: '모든 사용자'   ← 이래야 폰 사파리에서 열려요
 *     → [배포] → [액세스 승인] → 나오는 '웹 앱 URL'(.../exec 로 끝나는 주소)을 복사한다.
 *  6. 그 주소를 피클에게 보내 주거나, 가계부 앱의 [설정 → 연결 주소]에 붙여넣는다.
 *
 *  ※ 시트(탭) 4개(entries, contracts, assets, meta)는 처음 요청이 들어올 때 자동으로 만들어져요.
 *     미리 만들어 보고 싶으면 편집기 위 함수 드롭다운에서 setupSheets 를 고르고 [실행]을 누르면 돼요.
 *  ※ 코드를 고친 뒤에는 [배포] → [배포 관리] → 연필(수정) → 버전 '새 버전' → [배포] 로 다시 올려야 반영돼요.
 *
 *  ⚠️ 이 4자리 PIN은 가족끼리 아무나 못 열게 하는 '간단한 잠금'이에요.
 *     주소를 아는 사람이면 누구나 PIN을 여러 번 시도할 수 있으니
 *     계좌번호·주민등록번호처럼 정말 민감한 정보는 적지 마세요.
 */

// ↓↓↓ 여기를 우리 가족만 아는 숫자 4개로 꼭 바꿔 주세요! 예) '4821'
const FAMILY_PIN = '여기에_4자리_숫자';

// 시트(탭) 이름과 열 구성 — 바꾸지 말고 그대로 두는 걸 추천해요.
const TABLES = {
  entries: {
    sheetName: 'entries',
    columns: ['id', 'type', 'payer', 'category', 'title', 'amount', 'date', 'memo', 'createdAt', 'updatedAt'],
    numCols: ['amount', 'createdAt', 'updatedAt']
  },
  contracts: {
    sheetName: 'contracts',
    columns: ['id', 'title', 'kind', 'owner', 'totalAmount', 'paidAmount', 'monthlyAmount', 'payDay', 'startDate', 'endDate', 'memo', 'status', 'updatedAt'],
    numCols: ['totalAmount', 'paidAmount', 'monthlyAmount', 'payDay', 'updatedAt']
  },
  assets: {
    sheetName: 'assets',
    columns: ['id', 'name', 'kind', 'owner', 'balance', 'memo', 'updatedAt'],
    numCols: ['balance', 'updatedAt']
  },
  meta: {
    sheetName: 'meta',
    columns: ['key', 'value', 'updatedAt'],
    numCols: ['updatedAt']
  }
};

const MAX_TEXT_LEN = 5000;

/* ============================================================
 *  웹 앱 진입점 (GET / POST)
 * ============================================================ */

function doGet(e) {
  return handleRequest_(e && e.parameter ? e.parameter : {}, null);
}

function doPost(e) {
  var body = {};
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    body = {};
  }
  var query = (e && e.parameter) ? e.parameter : {};
  return handleRequest_(query, body);
}

function handleRequest_(query, body) {
  var params = {};
  copyInto_(params, query);
  copyInto_(params, body);
  if (typeof params.data === 'string' && params.data) {
    try { copyInto_(params, JSON.parse(params.data)); } catch (err) {}
  }
  var callback = typeof params.callback === 'string' ? params.callback : '';
  var respond = function (obj) { return respond_(obj, callback); };

  // 1) PIN 설정 확인 — 아직 4자리 숫자로 바꾸지 않았으면 안내
  if (!/^\d{4}$/.test(String(FAMILY_PIN))) {
    return respond({
      ok: false,
      error: 'PIN_NOT_SET',
      message: '구글 시트 스크립트에서 FAMILY_PIN을 4자리 숫자로 바꿔 주세요.'
    });
  }

  // 2) PIN 확인 (간단한 잠금)
  if (String(params.pin || '') !== String(FAMILY_PIN)) {
    return respond({ ok: false, error: 'BAD_PIN', message: 'PIN이 맞지 않아요.' });
  }

  var action = String(params.action || 'loadAll');

  // 3) 동시 편집 충돌 방지용 잠금
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    return respond({ ok: false, error: 'BUSY', message: '다른 사람이 저장하는 중이에요. 잠시 후 다시 시도해 주세요.' });
  }

  try {
    if (action === 'loadAll') return respond(loadAll_());
    if (action === 'upsert') return respond(upsert_(params));
    if (action === 'remove') return respond(remove_(params));
    if (action === 'setMeta') return respond(setMeta_(params));
    return respond({ ok: false, error: 'BAD_ACTION', message: '알 수 없는 요청이에요: ' + action });
  } catch (err) {
    return respond({
      ok: false,
      error: 'SERVER',
      message: '저장 중 문제가 생겼어요: ' + (err && err.message ? err.message : err)
    });
  } finally {
    try { lock.releaseLock(); } catch (err2) {}
  }
}

function copyInto_(target, src) {
  if (!src || typeof src !== 'object') return;
  Object.keys(src).forEach(function (k) {
    if (src[k] !== undefined && src[k] !== null) target[k] = src[k];
  });
}

function respond_(obj, callback) {
  var json = JSON.stringify(obj);
  if (callback && /^[A-Za-z_$][0-9A-Za-z_$]*$/.test(callback)) {
    // JSONP 응답 (CORS 없이 불러오기용)
    return ContentService
      .createTextOutput(callback + '(' + json.replace(/</g, '\\u003c') + ')')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService
    .createTextOutput(json)
    .setMimeType(ContentService.MimeType.JSON);
}

/* ============================================================
 *  액션: loadAll / upsert / remove / setMeta
 * ============================================================ */

function loadAll_() {
  var entries = readTable_('entries');
  var contracts = readTable_('contracts');
  var assets = readTable_('assets');
  var metaRows = readTable_('meta');
  var meta = {};
  metaRows.forEach(function (row) {
    if (row.key) meta[String(row.key)] = String(row.value);
  });
  return {
    ok: true,
    entries: entries,
    contracts: contracts,
    assets: assets,
    meta: meta,
    serverTime: Date.now()
  };
}

function upsert_(params) {
  var table = String(params.table || '');
  if (!TABLES[table] || table === 'meta') {
    return { ok: false, error: 'BAD_TABLE', message: '알 수 없는 표예요.' };
  }
  var item = params.item;
  if (typeof item === 'string') {
    try { item = JSON.parse(item); } catch (err) { item = null; }
  }
  if (!item || typeof item !== 'object') {
    return { ok: false, error: 'BAD_ITEM', message: '저장할 내용이 비어 있어요.' };
  }
  var def = TABLES[table];
  var id = String(item.id || '').trim();
  if (!id) {
    return { ok: false, error: 'BAD_ID', message: 'id가 없어요.' };
  }

  var sheet = getSheet_(def);
  var now = Date.now();
  var row = buildRow_(def, item, now);
  var rowIndex = findRow_(sheet, id);
  if (rowIndex > 0) {
    sheet.getRange(rowIndex, 1, 1, def.columns.length).setValues([row]);
  } else {
    sheet.getRange(Math.max(sheet.getLastRow(), 1) + 1, 1, 1, def.columns.length).setValues([row]);
  }
  return { ok: true, id: id, updatedAt: now };
}

function remove_(params) {
  var table = String(params.table || '');
  if (!TABLES[table] || table === 'meta') {
    return { ok: false, error: 'BAD_TABLE', message: '알 수 없는 표예요.' };
  }
  var id = String(params.id || '').trim();
  if (!id) {
    return { ok: false, error: 'BAD_ID', message: 'id가 없어요.' };
  }
  var def = TABLES[table];
  var sheet = getSheet_(def);
  var rowIndex = findRow_(sheet, id);
  if (rowIndex > 0) {
    sheet.deleteRow(rowIndex);
    return { ok: true, removed: true };
  }
  return { ok: true, removed: false };
}

function setMeta_(params) {
  var key = String(params.key || '').trim();
  if (!key) {
    return { ok: false, error: 'BAD_KEY', message: 'key가 없어요.' };
  }
  var value = params.value;
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') value = JSON.stringify(value);

  var def = TABLES.meta;
  var sheet = getSheet_(def);
  var now = Date.now();
  var row = buildRow_(def, { key: key, value: value, updatedAt: now }, now);
  var rowIndex = findRow_(sheet, key);
  if (rowIndex > 0) {
    sheet.getRange(rowIndex, 1, 1, def.columns.length).setValues([row]);
  } else {
    sheet.getRange(Math.max(sheet.getLastRow(), 1) + 1, 1, 1, def.columns.length).setValues([row]);
  }
  return { ok: true, key: key };
}

/* ============================================================
 *  시트 준비 · 읽기 · 쓰기
 * ============================================================ */

/** 편집기에서 한 번 돌려 보는 용도: 시트 4개를 미리 만들고 헤더를 넣어 둡니다. */
function setupSheets() {
  Object.keys(TABLES).forEach(function (t) {
    getSheet_(TABLES[t]);
  });
  SpreadsheetApp.getActiveSpreadsheet().toast('시트 4개(entries, contracts, assets, meta)가 준비됐어요.', '우리집가계부', 5);
}

function getSpreadsheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error('이 스크립트가 구글 시트에 붙어 있지 않아요. 시트의 [확장 프로그램] → [Apps Script]에서 열어 주세요.');
  }
  return ss;
}

function getSheet_(def) {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(def.sheetName);
  var isNew = false;
  if (!sheet) {
    sheet = ss.insertSheet(def.sheetName);
    isNew = true;
  }
  var props = PropertiesService.getScriptProperties();
  var initKey = 'initialized_' + def.sheetName;
  var lastRow = sheet.getLastRow();
  var needInit = isNew || lastRow === 0 || props.getProperty(initKey) !== 'yes';
  if (needInit) {
    if (lastRow === 0) {
      sheet.getRange(1, 1, 1, def.columns.length).setValues([def.columns]);
    }
    sheet.getRange(1, 1, 1, def.columns.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
    // 글자 열은 글자 그대로('@'), 숫자 열은 숫자 서식으로 보이게
    def.columns.forEach(function (col, i) {
      var isNum = def.numCols.indexOf(col) >= 0;
      sheet.getRange(1, i + 1, sheet.getMaxRows(), 1).setNumberFormat(isNum ? '#,##0' : '@');
    });
    props.setProperty(initKey, 'yes');
  }
  return sheet;
}

function readTable_(tableName) {
  var def = TABLES[tableName];
  var sheet = getSheet_(def);
  var lastRow = sheet.getLastRow();
  var width = def.columns.length;
  var out = [];
  if (lastRow < 2) return out;
  var values = sheet.getRange(2, 1, lastRow - 1, width).getValues();
  for (var r = 0; r < values.length; r++) {
    var row = values[r];
    var allEmpty = true;
    for (var c = 0; c < row.length; c++) {
      if (row[c] !== '' && row[c] !== null && row[c] !== undefined) { allEmpty = false; break; }
    }
    if (allEmpty) continue;
    var obj = {};
    for (var i = 0; i < def.columns.length; i++) {
      obj[def.columns[i]] = normalizeCell_(row[i], def, def.columns[i]);
    }
    out.push(obj);
  }
  return out;
}

function normalizeCell_(v, def, col) {
  var isNum = def.numCols.indexOf(col) >= 0;
  if (isNum) {
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    var n = Number(String(v).replace(/,/g, ''));
    return isFinite(n) ? n : 0;
  }
  if (v instanceof Date) {
    var tz = Session.getScriptTimeZone();
    if (col.indexOf('Date') >= 0 || col === 'date') {
      return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
    }
    return Utilities.formatDate(v, tz, 'yyyy-MM-dd HH:mm:ss');
  }
  return (v === null || v === undefined) ? '' : String(v);
}

function findRow_(sheet, id) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return 0;
  var values = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  var target = String(id);
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][0]) === target) return i + 2;
  }
  return 0;
}

function buildRow_(def, item, now) {
  return def.columns.map(function (col) {
    if (col === 'updatedAt') return now;
    if (col === 'createdAt') {
      var created = Number(item.createdAt);
      return isFinite(created) && created > 0 ? created : now;
    }
    if (def.numCols.indexOf(col) >= 0) {
      var n = Number(item[col]);
      return isFinite(n) ? Math.round(n) : 0;
    }
    var s = (item[col] === undefined || item[col] === null) ? '' : String(item[col]);
    if (s.length > MAX_TEXT_LEN) s = s.slice(0, MAX_TEXT_LEN);
    // 스프레드시트가 수식으로 읽지 않도록 '=' 로 시작하면 작은따옴표를 붙여 글자로 저장
    if (s.charAt(0) === '=') s = "'" + s;
    return s;
  });
}
