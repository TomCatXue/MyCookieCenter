/**
 * 移动云盘 · 凭据捕获（Authorization / 设备令牌 / UA）
 * 触发：
 *   - 打开移动云盘 App 首页，命中 user-njs.yun.139.com/user/ → 抓 Authorization + UA
 *   - 领云朵/抢兑请求 receiveV3（mrp.mcloud.139.com）→ 抓设备令牌 + UA
 * 存储：ydyp_data（数组，含 deviceToken/ua）/ ydyp_device_id / ydyp_cache
 * 同步：呆呆面板 YDYP_AUTH（经取凭证网关，按来源分行）
 */

const DATA_KEY = 'ydyp_data';
const DEVICE_KEY = 'ydyp_device_id';
const TOKEN_KEY = 'ydyp_device_token';
const UA_KEY = 'ydyp_ua';
const CACHE_KEY = 'ydyp_cache';
const NOTIFY_KEY = 'yundisk_notify_time';
const NOTIFY_GAP_MS = 10 * 1000;

function getHeader(headers, name) {
  const target = String(name).toLowerCase();
  for (const key in headers || {}) {
    if (String(key).toLowerCase() === target) return headers[key];
  }
  return '';
}

function decodeAuthorization(value) {
  const raw = String(value || '').trim().replace(/^Basic\s+/i, '');
  return Buffer.from(raw, 'base64').toString('utf8');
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
    if (callback) callback({ ok: false, reason: '未配置 tools 网关' });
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
    timeout: isLoon ? 20000 : 20,
  };
  const timer = setTimeout(() => {
    if (callback) callback({ ok: false, reason: '同步超时(20s)' });
  }, 22000);
  $httpClient.post(options, (error, response, data) => {
    clearTimeout(timer);
    if (error) {
      if (callback) callback({ ok: false, reason: String(error.message || error) });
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
      if (callback) callback({ ok: false, reason });
      return;
    }
    if (callback) callback({ ok: true, result });
  });
}

function getStoredList() {
  try {
    const parsed = JSON.parse($persistentStore.read(DATA_KEY) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

function saveRecord(record) {
  const list = getStoredList();
  const index = list.findIndex(item => item.phone === record.phone);
  if (index >= 0) {
    // 已有记录：合并（Authorization 更新，deviceToken/ua 只补缺不覆盖）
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
    $persistentStore.write(JSON.stringify(list), DATA_KEY);
    $persistentStore.write(merged.deviceId, DEVICE_KEY);
    let previousCache = {};
    try {
      previousCache = JSON.parse($persistentStore.read(CACHE_KEY) || '{}');
    } catch (error) {
      previousCache = {};
    }
    $persistentStore.write(JSON.stringify(mergeCacheRecord(previousCache, merged)), CACHE_KEY);
    return { changed, list, record: merged };
  }
  // 新记录
  list.push(record);
  $persistentStore.write(JSON.stringify(list), DATA_KEY);
  $persistentStore.write(record.deviceId, DEVICE_KEY);
  let previousCache = {};
  try {
    previousCache = JSON.parse($persistentStore.read(CACHE_KEY) || '{}');
  } catch (error) {
    previousCache = {};
  }
  $persistentStore.write(JSON.stringify(mergeCacheRecord(previousCache, record)), CACHE_KEY);
  return { changed: true, list, record };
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

function notify(record, changed, syncResult, capturedParts) {
  const last = Number($persistentStore.read(NOTIFY_KEY) || 0);
  if (Date.now() - last < NOTIFY_GAP_MS) return;
  $persistentStore.write(String(Date.now()), NOTIFY_KEY);
  const parts = capturedParts || [];
  const partText = parts.length ? `\n• 已捕获: ${parts.join('、')}` : '';
  const tokenState = record.deviceToken ? '✅' : '⚠️ 未捕获';
  const uaState = record.ua ? '✅' : '⚠️ 未捕获';
  $notification.post(
    '移动云盘',
    changed ? '🎉 凭据已捕获' : '✅ 凭据有效（未变化）',
    `• 账号: ${maskPhone(record.phone)}${partText}\n• 设备令牌: ${tokenState}\n• UA: ${uaState}\n• 呆呆: ${syncResult && syncResult.ok ? '已同步' : (syncResult ? syncResult.reason : '未配置')}`
  );
}

function PersistentStorage() {
  this.get = key => $persistentStore.read(key);
  this.set = (value, key) => $persistentStore.write(value, key);
}

if (typeof $request !== 'undefined') {
  try {
    if ($request.method !== 'OPTIONS') {
      const authorization = getHeader($request.headers, 'Authorization');
      const ua = getHeader($request.headers, 'User-Agent');
      const url = String($request.url || '');

      // 情况1：领云朵/抢兑请求（receiveV3），body 里有 deviceId（设备令牌），无 Authorization
      // deviceToken 是设备级全局值，不区分账号，存全局 key
      if (url.includes('/ycloud/signin/page/receiveV3')) {
        const body = $request.body || '';
        const deviceToken = parseDeviceTokenFromBody(body);
        const captured = [];
        if (deviceToken) {
          $persistentStore.write(deviceToken, TOKEN_KEY);
          captured.push('设备令牌');
        }
        if (ua) {
          $persistentStore.write(ua, UA_KEY);
          captured.push('UA');
        }
        if (captured.length) {
          const storage = new PersistentStorage();
          const payload = buildToolsSyncPayload(
            storage,
            getStorageValue(storage, '@tools.address'),
            getStorageValue(storage, '@tools.token')
          );
          // 用已有的账号记录做通知展示（若无记录则用占位）
          const list = getStoredList();
          const anyRecord = list[0] || { phone: '', deviceToken: deviceToken || '', ua: ua || '' };
          pushToToolsGateway(payload, syncResult => notify(anyRecord, true, syncResult, captured));
        } else {
          console.log('[YunDisk] 设备令牌捕获：请求体无 deviceId 且无 UA');
        }
      } else {
        // 情况2：普通请求，抓 Authorization + UA
        const record = parseAuthorizationRecord(authorization);
        if (record) {
          record.ua = ua || '';
          // 补上全局已捕获的 deviceToken（如有）
          record.deviceToken = $persistentStore.read(TOKEN_KEY) || record.deviceToken || '';
          const result = saveRecord(record);
          const storage = new PersistentStorage();
          const payload = buildToolsSyncPayload(
            storage,
            getStorageValue(storage, '@tools.address'),
            getStorageValue(storage, '@tools.token')
          );
          const parts = ['Authorization'];
          if (ua) parts.push('UA');
          if (record.deviceToken) parts.push('设备令牌');
          pushToToolsGateway(payload, syncResult => notify(result.record, result.changed, syncResult, parts));
        } else {
          console.log('[YunDisk] Authorization 缺失或格式无效');
        }
      }
    }
  } catch (error) {
    console.log(`[YunDisk] 捕获失败: ${error.message || error}`);
  }
}

if (typeof $done !== 'undefined') $done({});

export { parseAuthorizationRecord, decodeAuthorization, maskPhone, mergeCacheRecord, buildToolsSyncPayload, getDaidaiSource, parseDeviceTokenFromBody };
