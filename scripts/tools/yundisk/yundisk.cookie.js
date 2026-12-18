/**
 * 移动云盘 · 凭据捕获（Authorization / 设备令牌 / UA）
 * 触发：
 *   - 打开移动云盘 App 首页，命中 user-njs.yun.139.com/user/ -> 抓 Authorization + UA
 *   - 领云朵/抢兑请求 receiveV3（mrp.mcloud.139.com）-> 抓设备令牌 + UA 并合并进 ydyp_data
 * 存储：ydyp_data（数组，可整段复制到青龙 YDYP_AUTH）/ ydyp_device_id / ydyp_device_token / ydyp_ua / ydyp_cache
 * 同步：优先呆呆面板 Open API（YDYP_AUTH），未配 Open API 时兼容 @tools.address 取凭证网关
 */

const SCRIPT_VERSION = '2026-12-18.r1';
const DATA_KEY = 'ydyp_data';
const DEVICE_KEY = 'ydyp_device_id';
const TOKEN_KEY = 'ydyp_device_token';
const UA_KEY = 'ydyp_ua';
const CACHE_KEY = 'ydyp_cache';
const NOTIFY_KEY = 'yundisk_notify_time';
const NOTIFY_GAP_MS = 10 * 1000;
const $ = new Env('移动云盘 · 凭据捕获');

function getHeader(headers, name) {
  const target = String(name).toLowerCase();
  for (const key in (headers || {})) {
    if (String(key).toLowerCase() === target) return headers[key];
  }
  return '';
}

function safeDecode(str) {
  try {
    return decodeURIComponent(str);
  } catch (e) {
    return str;
  }
}

function base64DecodeUtf8(b64) {
  const clean = String(b64 || '').trim().replace(/[^A-Za-z0-9+/=]/g, '').replace(/=+$/g, '');
  if (!clean) return '';
  if (typeof $base64 !== 'undefined' && $base64.decode) {
    try {
      return $base64.decode(clean);
    } catch (e) {}
  }
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(clean, 'base64').toString('utf8');
  }
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const bytes = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = chars.indexOf(clean[i]);
    const c1 = i + 1 < clean.length ? chars.indexOf(clean[i + 1]) : 0;
    const c2 = i + 2 < clean.length ? chars.indexOf(clean[i + 2]) : 0;
    const c3 = i + 3 < clean.length ? chars.indexOf(clean[i + 3]) : 0;
    const triple = ((c0 & 63) << 18) | ((c1 & 63) << 12) | ((c2 & 63) << 6) | (c3 & 63);
    bytes.push((triple >>> 16) & 0xff);
    if (i + 2 < clean.length) bytes.push((triple >>> 8) & 0xff);
    if (i + 3 < clean.length) bytes.push(triple & 0xff);
  }
  return decodeURIComponent(bytes.map(b => `%${(`0${b.toString(16)}`).slice(-2)}`).join(''));
}

function decodeAuthorization(value) {
  let raw = String(value || '').trim();
  const atIndex = raw.lastIndexOf('@');
  if (atIndex >= 0 && /^Basic(%20|\s+)/i.test(raw.slice(atIndex + 1))) {
    raw = raw.slice(atIndex + 1).trim();
  }
  if (/^Basic%20/i.test(raw)) raw = safeDecode(raw.slice(8)).trim();
  else raw = raw.replace(/^Basic\s+/i, '').trim();
  return base64DecodeUtf8(raw);
}

function parseAuthorizationRecord(authorization) {
  const raw = decodeAuthorization(authorization);
  const parts = raw.split(':');
  if (parts.length < 3 || !/^1\d{10}$/.test(parts[1])) return null;
  return {
    Authorization: String(authorization || '').trim(),
    phone: parts[1],
    deviceId: '',
    deviceToken: '',
    ua: '',
  };
}

// 从 receiveV3 请求体里解析 deviceId（即设备令牌，88 字符 base64，B 开头）
function parseDeviceTokenFromBody(body) {
  const text = String(body || '');
  if (!text) return '';
  const match = text.match(/["']deviceId["']\s*:\s*["']([^"']+)["']/);
  return match ? match[1] : '';
}

function maskPhone(phone) {
  const value = String(phone || '');
  return value.length >= 11 ? `${value.slice(0, 3)}****${value.slice(-4)}` : value;
}

function getStorageValue(storage, key, fallback = '') {
  if (!storage || !storage.get) return fallback;
  const value = storage.get(key);
  return value === undefined || value === null ? fallback : String(value);
}

function normalizeSource(value) {
  return String(value || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
}

function generateSource() {
  return `dev_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function getDaidaiSource(storage) {
  const source = normalizeSource(getStorageValue(storage, '@daidai.device'));
  if (source) return source;
  const generated = generateSource();
  if (storage && storage.set) storage.set(generated, '@daidai.device');
  return generated;
}

function getDaidaiConfig() {
  let hostRaw = $.getdata('daidai_panel_host');
  let appKey = String($.getdata('daidai_panel_app_key') || '').trim();
  let appSecret = String($.getdata('daidai_panel_app_secret') || '').trim();

  if (typeof $argument !== 'undefined' && $argument) {
    const argStr = typeof $argument === 'string' ? $argument : '';
    if (argStr) {
      const mHost = argStr.match(/(?:^|[&?])(?:host|daidai_url)=([^&]+)/i);
      const mKey = argStr.match(/(?:^|[&?])(?:key|daidai_key)=([^&]+)/i);
      const mSec = argStr.match(/(?:^|[&?])(?:secret|daidai_secret)=([^&]+)/i);
      if (mHost && safeDecode(mHost[1]).trim()) {
        hostRaw = safeDecode(mHost[1]).trim();
        $.setdata(hostRaw, 'daidai_panel_host');
      }
      if (mKey && safeDecode(mKey[1]).trim()) {
        appKey = safeDecode(mKey[1]).trim();
        $.setdata(appKey, 'daidai_panel_app_key');
      }
      if (mSec && safeDecode(mSec[1]).trim()) {
        appSecret = safeDecode(mSec[1]).trim();
        $.setdata(appSecret, 'daidai_panel_app_secret');
      }
    }
  }
  let host = String(hostRaw || '').trim();
  host = host.replace(/\/+(api|envs)?\/?$/i, '').replace(/\/+$/, '');
  if (host && !/^https?:\/\//i.test(host)) host = `http://${host}`;
  return { host, appKey, appSecret };
}

function matchEnvRow(rows, phones) {
  if (!Array.isArray(rows) || !rows.length) return { target: null, reason: '' };
  if (rows.length === 1) return { target: rows[0], reason: '' };
  const list = (phones || []).map(p => String(p || '').trim()).filter(Boolean);
  for (const r of rows) {
    const vStr = String(r.value || '');
    const rStr = String(r.remarks || '');
    if (list.some(p => vStr.includes(p) || rStr.includes(p))) {
      return { target: r, reason: '' };
    }
  }
  return {
    target: null,
    reason: `面板存在 ${rows.length} 条同名 YDYP_AUTH 且未匹配到当前手机号，防误伤已拒绝覆盖`,
  };
}

function syncToDaidaiOpenApi(list, callback) {
  const cfg = getDaidaiConfig();
  if (!cfg.host || !cfg.appKey || !cfg.appSecret) {
    return false;
  }
  const syncEnabled = String($.getdata('daidai_sync_enabled') || 'true').toLowerCase();
  if (syncEnabled === 'false') {
    if (callback) callback({ ok: false, reason: '自动同步已关闭' });
    return true;
  }
  if (!Array.isArray(list) || !list.length) {
    if (callback) callback({ ok: false, reason: '尚无账号记录可同步' });
    return true;
  }

  const name = 'YDYP_AUTH';
  const valStr = JSON.stringify(list);
  const phones = list.map(item => item && item.phone).filter(Boolean);
  const panelGroup = String($.getdata('daidai_panel_group') || '移动云盘').trim();

  let called = false;
  const safeCb = (res) => {
    if (called) return;
    called = true;
    if (callback) callback(res);
  };
  const timer = setTimeout(() => {
    safeCb({ ok: false, reason: '同步请求超时(3.5s)' });
  }, 3500);
  const finishSync = (res) => {
    clearTimeout(timer);
    safeCb(res);
  };

  const doRequest = (method, path, headers, body, next) => {
    if (typeof $httpClient === 'undefined' || !$httpClient) {
      return next(new Error('无 $httpClient 环境'));
    }
    const opts = {
      url: cfg.host + path,
      method,
      headers: Object.assign({ 'Content-Type': 'application/json', Accept: 'application/json' }, headers || {}),
      timeout: 3000,
    };
    if (body) opts.body = typeof body === 'string' ? body : JSON.stringify(body);
    $httpClient[method.toLowerCase()](opts, (err, resp, data) => {
      if (err) return next(err);
      let json = null;
      try { json = typeof data === 'string' ? JSON.parse(data) : data; } catch (e) {}
      next(null, (resp && (resp.statusCode || resp.status)) || 0, json, data);
    });
  };

  const fetchToken = (tCb) => {
    try {
      const cache = JSON.parse($.getdata('daidai_panel_token_cache') || '{}');
      if (cache.host === cfg.host && cache.appKey === cfg.appKey && cache.token && Number(cache.expiresAt || 0) > Date.now() + 60000) {
        return tCb(null, cache.token);
      }
    } catch (e) {}
    doRequest('POST', '/api/open-api/token', {}, { app_key: cfg.appKey, app_secret: cfg.appSecret }, (err, status, json) => {
      if (err || !json) return tCb(err || new Error('获取 Token 无响应'));
      const d = json.data || json;
      if (!d.access_token) return tCb(new Error('未返回 access_token'));
      const exp = Date.now() + Number(d.expires_in || 86400) * 1000;
      $.setdata(JSON.stringify({ host: cfg.host, appKey: cfg.appKey, token: d.access_token, expiresAt: exp }), 'daidai_panel_token_cache');
      tCb(null, d.access_token);
    });
  };

  const doSync = (tok, qJson) => {
    const authH = { Authorization: `Bearer ${tok}` };
    const proceed = (res) => {
      const rows = (res && Array.isArray(res.data) ? res.data : []).filter(it => it && it.name === name);
      const matched = matchEnvRow(rows, phones);
      if (matched.reason) return finishSync({ ok: false, reason: matched.reason });
      const target = matched.target;

      if (target) {
        if (String(target.value) === valStr && target.enabled !== false) {
          return finishSync({ ok: true, action: 'unchanged', envId: target.id });
        }
        doRequest('PUT', `/api/envs/${target.id}`, authH, { value: valStr, enabled: true }, (uErr) => {
          if (uErr) return finishSync({ ok: false, reason: `更新失败: ${uErr.message}` });
          finishSync({ ok: true, action: 'updated', envId: target.id });
        });
      } else {
        const remarks = phones.length ? `MyCookieCenter (phone:${phones.join(',')})` : 'MyCookieCenter 自动同步';
        doRequest('POST', '/api/envs', authH, { name, value: valStr, group: panelGroup, remarks }, (cErr, s, cJson) => {
          if (cErr) return finishSync({ ok: false, reason: `创建失败: ${cErr.message}` });
          const newId = (cJson && cJson.data && cJson.data.id) || '';
          finishSync({ ok: true, action: 'created', envId: newId });
        });
      }
    };

    if (qJson) {
      proceed(qJson);
    } else {
      doRequest('GET', `/api/envs?names=${encodeURIComponent(name)}&all=1`, authH, null, (err, s, j) => {
        if (err || !j) return finishSync({ ok: false, reason: '查询变量无响应' });
        proceed(j);
      });
    }
  };

  fetchToken((tErr, token) => {
    if (tErr) return finishSync({ ok: false, reason: `登录失败: ${tErr.message || tErr}` });
    const authH = { Authorization: `Bearer ${token}` };
    doRequest('GET', `/api/envs?names=${encodeURIComponent(name)}&all=1`, authH, null, (gErr, status, gJson) => {
      if (status === 401) {
        $.setdata('', 'daidai_panel_token_cache');
        fetchToken((rErr, rToken) => {
          if (rErr) return finishSync({ ok: false, reason: 'Token 重试刷新失败' });
          doSync(rToken);
        });
        return;
      }
      if (gErr || !gJson) return finishSync({ ok: false, reason: '查询变量无响应' });
      doSync(token, gJson);
    });
  });
  return true;
}

function buildToolsSyncPayload(storage, api, token) {
  const address = String(api || '').replace(/\/+$/, '');
  const accessToken = String(token || '').trim();
  if (!address || !accessToken) return null;
  const data = getStorageValue(storage, DATA_KEY);
  const cache = getStorageValue(storage, CACHE_KEY);
  const deviceId = getStorageValue(storage, DEVICE_KEY);
  const deviceToken = getStorageValue(storage, TOKEN_KEY);
  const ua = getStorageValue(storage, UA_KEY);
  if (!data && !cache && !deviceId && !deviceToken && !ua) return null;
  const envs = data ? [{ name: 'YDYP_AUTH', value: data }] : [];
  const boxjs = [
    cache ? { key: CACHE_KEY, value: cache } : null,
    deviceId ? { key: DEVICE_KEY, value: deviceId } : null,
    deviceToken ? { key: TOKEN_KEY, value: deviceToken } : null,
    ua ? { key: UA_KEY, value: ua } : null,
  ].filter(Boolean);
  return {
    api: address,
    token: accessToken,
    body: { envs, boxjs, source: getDaidaiSource(storage) },
  };
}

function pushToToolsGateway(payload, callback) {
  if (!payload || typeof $httpClient === 'undefined' || !$httpClient) {
    if (callback) callback({ ok: false, reason: '呆呆面板未配置' });
    return;
  }
  const isLoon = typeof $loon !== 'undefined';
  const options = {
    url: `${payload.api}/api/daidai/env/sync`,
    method: 'POST',
    headers: {
      'X-Token': payload.token,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload.body),
    timeout: isLoon ? 3000 : 3,
  };
  let called = false;
  const safeCb = (res) => {
    if (called) return;
    called = true;
    if (callback) callback(res);
  };
  const timer = setTimeout(() => {
    safeCb({ ok: false, reason: '同步超时(3.5s)' });
  }, 3500);
  $httpClient.post(options, (error, response, data) => {
    clearTimeout(timer);
    if (error) {
      safeCb({ ok: false, reason: String(error.message || error) });
      return;
    }
    let result = null;
    try {
      result = JSON.parse(data);
    } catch (parseError) {
      result = null;
    }
    if (result && (result.error || (result.failed || []).length)) {
      const reason = result.error || (result.failed || []).map(item => item.name || item.key).join(',');
      safeCb({ ok: false, reason });
      return;
    }
    safeCb({ ok: true, result });
  });
}

function getStoredList() {
  try {
    const parsed = JSON.parse($.getdata(DATA_KEY) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

function mergeCacheRecord(cache, record) {
  const merged = { ...(cache || {}) };
  merged[record.phone] = {
    account: record.phone,
    token: record.Authorization,
    deviceId: record.deviceId || '',
    deviceToken: record.deviceToken || '',
    ua: record.ua || '',
    updatedAt: Date.now(),
  };
  return merged;
}

function writeCacheRecords(records) {
  let previousCache = {};
  try {
    previousCache = JSON.parse($.getdata(CACHE_KEY) || '{}');
  } catch (error) {
    previousCache = {};
  }
  let nextCache = previousCache;
  for (const r of records) {
    nextCache = mergeCacheRecord(nextCache, r);
  }
  $.setdata(JSON.stringify(nextCache), CACHE_KEY);
}

function saveRecord(record) {
  const list = getStoredList();
  const index = list.findIndex(item => item.phone === record.phone);
  if (index >= 0) {
    const existing = list[index];
    const merged = {
      ...existing,
      Authorization: record.Authorization || existing.Authorization,
      deviceId: record.deviceId || existing.deviceId || '',
      deviceToken: record.deviceToken || existing.deviceToken || '',
      ua: record.ua || existing.ua || '',
    };
    const changed = merged.Authorization !== existing.Authorization
      || merged.deviceToken !== existing.deviceToken
      || merged.ua !== existing.ua;
    list[index] = merged;
    $.setdata(JSON.stringify(list), DATA_KEY);
    $.setdata(merged.deviceId, DEVICE_KEY);
    writeCacheRecords([merged]);
    return { changed, list, record: merged };
  }
  list.push(record);
  $.setdata(JSON.stringify(list), DATA_KEY);
  $.setdata(record.deviceId, DEVICE_KEY);
  writeCacheRecords([record]);
  return { changed: true, list, record };
}

function applyDeviceMetaToStoredList(deviceToken, ua) {
  const list = getStoredList();
  if (!list.length) return { changed: false, list };
  let changed = false;
  const updatedList = list.map(item => {
    const next = { ...item };
    if (deviceToken && next.deviceToken !== deviceToken) {
      next.deviceToken = deviceToken;
      changed = true;
    }
    if (ua && next.ua !== ua) {
      next.ua = ua;
      changed = true;
    }
    return next;
  });
  if (changed) {
    $.setdata(JSON.stringify(updatedList), DATA_KEY);
    writeCacheRecords(updatedList);
  }
  return { changed, list: updatedList };
}

function notify(record, changed, syncResult, capturedParts, tag = 'auth') {
  const key = `${NOTIFY_KEY}_${tag}`;
  const last = Number($.getdata(key) || 0);
  if (Date.now() - last < NOTIFY_GAP_MS) return;
  $.setdata(String(Date.now()), key);
  const parts = capturedParts || [];
  const partText = parts.length ? `\n• 已捕获: ${parts.join('、')}` : '';
  const tokenState = record.deviceToken ? '✅' : '⚠️ 未捕获';
  const uaState = record.ua ? '✅' : '⚠️ 未捕获';
  let syncText = '未配置';
  if (syncResult) {
    if (syncResult.ok) {
      const act = syncResult.action === 'created' ? '已新建入库' : (syncResult.action === 'updated' ? '已更新入库' : (syncResult.action === 'unchanged' ? '无变化' : '已同步'));
      syncText = `YDYP_AUTH ${act}${syncResult.envId ? ` (ID: ${syncResult.envId})` : ''}`;
    } else {
      syncText = syncResult.reason || '未配置';
    }
  }
  $.msg(
    '移动云盘',
    changed ? '🎉 凭据已捕获' : '✅ 凭据有效（未变化）',
    `• 账号: ${maskPhone(record.phone) || '待关联'}\n• 设备令牌: ${tokenState}\n• UA: ${uaState}${partText}\n• 呆呆: ${syncText}`
  );
}

function syncListToPanel(list, cb) {
  if (syncToDaidaiOpenApi(list, cb)) return;
  const storage = {
    get: key => $.getdata(key),
    set: (value, key) => $.setdata(value, key),
  };
  const payload = buildToolsSyncPayload(
    storage,
    getStorageValue(storage, '@tools.address'),
    getStorageValue(storage, '@tools.token')
  );
  pushToToolsGateway(payload, cb);
}

function runCapture() {
  $.log(`[YunDisk] 脚本版本 ${SCRIPT_VERSION}`);
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    $done({});
  };

  try {
    if ($request.method !== 'OPTIONS') {
      const authorization = getHeader($request.headers, 'Authorization');
      const ua = getHeader($request.headers, 'User-Agent');
      const url = String($request.url || '');

      // 情况1：领云朵/抢兑请求（receiveV3），body 里有 deviceId（设备令牌，88 字符 base64）
      if (url.includes('/ycloud/signin/page/receiveV3')) {
        const body = $request.body || '';
        const deviceToken = parseDeviceTokenFromBody(body);
        const captured = [];
        if (deviceToken) {
          $.setdata(deviceToken, TOKEN_KEY);
          captured.push('设备令牌');
        }
        if (ua) {
          $.setdata(ua, UA_KEY);
          captured.push('UA');
        }
        if (captured.length) {
          const { changed, list } = applyDeviceMetaToStoredList(deviceToken, ua);
          const anyRecord = list[0] || { phone: '', deviceToken: deviceToken || '', ua: ua || '' };
          if (list.length) {
            syncListToPanel(list, (syncResult) => {
              notify(anyRecord, changed || true, syncResult, captured, 'device');
              finish();
            });
          } else {
            notify(anyRecord, true, { ok: false, reason: '请回首页触发一次账号捕获后再同步' }, captured, 'device');
            finish();
          }
          return;
        }
        $.log('[YunDisk] 设备令牌捕获：请求体无 deviceId 且无 UA');
        finish();
        return;
      }

      // 情况2：普通请求，抓 Authorization + UA
      const record = parseAuthorizationRecord(authorization);
      if (record) {
        record.ua = ua || $.getdata(UA_KEY) || '';
        record.deviceToken = $.getdata(TOKEN_KEY) || record.deviceToken || '';
        const result = saveRecord(record);
        const parts = ['Authorization'];
        if (result.record.ua) parts.push('UA');
        if (result.record.deviceToken) parts.push('设备令牌');
        syncListToPanel(result.list, (syncResult) => {
          notify(result.record, result.changed, syncResult, parts);
          finish();
        });
        return;
      }
      $.log('[YunDisk] Authorization 缺失或格式无效');
    }
  } catch (error) {
    $.log(`[YunDisk] 捕获失败: ${error.message || error}`);
  }
  finish();
}

if (typeof $request !== 'undefined') {
  runCapture();
}

function Env(name) {
  this.name = name;
  this.getdata = function (k) {
    if (typeof $persistentStore !== 'undefined') return $persistentStore.read(k);
    if (typeof $prefs !== 'undefined') return $prefs.valueForKey(k);
    return null;
  };
  this.setdata = function (v, k) {
    if (typeof $persistentStore !== 'undefined') return $persistentStore.write(v, k);
    if (typeof $prefs !== 'undefined') return $prefs.setValueForKey(v, k);
    return false;
  };
  this.msg = function (t, s, b) {
    if (typeof $notification !== 'undefined' && $notification && $notification.post) {
      $notification.post(t, s, b);
    } else if (typeof $notify !== 'undefined') {
      $notify(t, s, b);
    }
    console.log(`[通知] ${t} - ${s}: ${b}`);
  };
  this.log = function (msg) { console.log(msg); };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    parseAuthorizationRecord,
    decodeAuthorization,
    maskPhone,
    mergeCacheRecord,
    buildToolsSyncPayload,
    getDaidaiSource,
    parseDeviceTokenFromBody,
    matchEnvRow,
  };
}
