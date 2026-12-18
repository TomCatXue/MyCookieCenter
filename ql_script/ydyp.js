#!/usr/bin/env node
/**
 * 移动云盘签到 / 商品抢兑（合并版）
 *
 * @cron 0 8 * * *
 * @tag 中国移动
 * new Env('移动云盘')
 *
 * 模式路由（YDYP_MODE）：
 *   sign     每日签到 + 云朵领取 + Token 自愈（默认）cron: 0 8 * * *
 *   exchange 商品抢兑 cron: 59 9,15,23 * * *（提前1分钟触发，脚本自动预热到整点首发）
 *   all      先签到后抢兑（手动）
 *
 * YDYP_AUTH：唯一账号变量，所有账号和字段都塞这里。
 *   推荐写法：@ 分隔，从左到右 = 手机号@Authorization@deviceToken@ua
 *     例：13800138000@Basic xxx@88字符base64@MCloudApp/13.0
 *     缺中间字段用连续 @@ 占位（如不填 deviceToken 但填 ua：手机号@Basic xxx@@MCloudApp/13.0）
 *     多账号用 & 或换行分隔。
 *   字段说明：
 *     deviceToken 强烈建议填（否则签到/领豆/抢兑回 614 未知设备）；从 App 抓 receiveV3 请求体里的 deviceId。
 *     ua 强烈建议填（真机 App User-Agent，否则 Node 默认 UA 易被风控）。
 *     deviceId 不用填，脚本按账号自动派生稳定值。
 *   兼容 JSON 数组写法（向后兼容）：
 *     [{"phone":"...","Authorization":"...","deviceToken":"...","ua":"..."}]
 *
 * 其余环境变量：
 *   YDYP_MODE     sign / exchange / all（默认 sign）
 *   YDYP_EXCHANGE_PRIZES  抢兑商品ID，英文逗号分隔，留空仅查询
 *   YDYP_DEBUG    true 输出响应详情
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const SCRIPT_VERSION = '1.0.1';
const CACHE_FILE = path.join(process.cwd(), 'ydyp_cache.json');
// 接口 expireTime 实测返回 2592000 秒（30 天）；此处为解析失败时的兜底值
const TOKEN_VALID_TIME = 30 * 24 * 3600 * 1000;
const TOKEN_REFRESH_ADVANCE = 5 * 24 * 3600 * 1000;
const MARKET_BASE_URL = 'https://mrp.mcloud.139.com';
const MARKET_SOURCE_ID = '1097';
const CLIENT_VERSION = '13.0.0';
const AUTH_SIGN_SECRET = 'sekaMdYYLIZfbCfm';
const REFRESH_TOKEN_AES_KEY = 'c7lXOigXahPnTViq';
const TOKENPK_INVITE_CODE = 'eb11f7338ef147c48b39d92ec14e75bd2008';
const TOKENPK_MARKET_NAME = '{{PHONE_9ye4j8vw}}';
const TOKENPK_SOURCE_ID = '1102';
const TOKENPK_PRIZE_PAGE_URL = 'https://m.mcloud.139.com/portal/cloudItem/index.html?path=getPrize&sourceid=1102';

const isDebug = /^(true|1|yes|on)$/i.test(process.env.YDYP_DEBUG || process.env.ydyp_debug || '');
const FORCE_RUN = /^(true|1|yes|on)$/i.test(process.env.FORCE_RUN || '');
const cache = loadStorage();
const messages = [];
const taskLogs = [];
const failedAccounts = [];

function log(value) {
  console.log(String(value));
}

function debug(value, title = 'debug') {
  if (isDebug) log(`\n----- ${title} -----\n${typeof value === 'string' ? value : JSON.stringify(value)}\n`);
}

function loadStorage() {
  try {
    return JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')) || {};
  } catch (error) {
    return {};
  }
}

function saveStorage() {
  fs.writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 2), 'utf8');
}

function ensureStorageEntry(account, token = '') {
  if (!cache[account]) cache[account] = {};
  if (token && !cache[account].token) cache[account].token = token;
  return cache[account];
}

function getStorageInfo(account) {
  return cache[account] || {};
}

function patchStorage(account, fields) {
  Object.assign(ensureStorageEntry(account), fields);
  saveStorage();
}

function normalizeAuthorization(token) {
  const value = String(token || '').trim().replace(/^@/, '').replace(/^Basic(%20|\s+)/i, '');
  return value ? `Basic ${value}` : '';
}

function extractRawToken(token) {
  const value = String(token || '').trim();
  if (/^Basic%20/i.test(value)) return decodeURIComponent(value.slice(8));
  if (/^Basic\s+/i.test(value)) return value.replace(/^Basic\s+/i, '');
  return value;
}

function buildAuthorization(account, rawToken) {
  return `Basic ${Buffer.from(`pc:${account}:${rawToken}`, 'utf8').toString('base64')}`;
}

function normalizePhone(value) {
  const phone = String(value || '').replace(/[^\dXx]/g, '');
  return /^\d{11}$/.test(phone) ? phone : '';
}

function parseYdypAccounts(raw) {
  const entries = String(raw || '')
    .split(/\r?\n|&/)
    .map(entry => entry.trim())
    .filter(Boolean);
  const accounts = [];

  for (const entry of entries) {
    // 写法 1：JSON 数组/对象（向后兼容）
    if (entry.startsWith('[') || entry.startsWith('{')) {
      const parsed = JSON.parse(entry);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of list) {
        const Authorization = normalizeAuthorization(item.Authorization || item.token || '');
        const phone = normalizePhone(item.phone || item.account || extractPhoneFromAuthorization(Authorization));
        if (Authorization && phone) accounts.push({
          Authorization,
          phone,
          deviceId: String(item.deviceId || '').trim(),
          deviceToken: String(item.deviceToken || item.device_token || '').trim(),
          ua: String(item.ua || item.userAgent || item.user_agent || '').trim(),
        });
      }
      continue;
    }

    // 写法 2：@ 分隔（推荐）—— 手机号@Authorization@deviceToken@ua
    // 缺中间字段用连续 @@ 占位；尾字段可省略
    const parts = entry.split('@');
    const phone = normalizePhone(parts[0]);
    // Authorization 可能是 "Basic xxx" 或裸 base64；从第 2 段开始
    const Authorization = normalizeAuthorization(parts[1] || '');
    const deviceToken = String(parts[2] || '').trim();
    const ua = parts.slice(3).join('@').trim();  // UA 里理论无 @，但保险起见 join 回来
    if (Authorization && phone) {
      accounts.push({ Authorization, phone, deviceId: '', deviceToken, ua });
      continue;
    }

    // 写法 3：裸 Authorization（无手机号），从 base64 反解手机号
    const bareAuth = normalizeAuthorization(entry);
    const barePhone = extractPhoneFromAuthorization(bareAuth);
    if (bareAuth && barePhone) accounts.push({ Authorization: bareAuth, phone: barePhone, deviceId: '', deviceToken: '', ua: '' });
  }
  return accounts;
}

function extractPhoneFromAuthorization(authorization) {
  const value = String(authorization || '').trim().replace(/^Basic(%20|\s+)/i, '');
  let raw = value;
  try {
    raw = Buffer.from(value, 'base64').toString('utf8');
  } catch (error) {
    raw = value;
  }
  const parts = raw.split(':');
  return parts.length >= 3 ? normalizePhone(parts[1]) : '';
}

function maskPhone(phone) {
  const value = String(phone || '');
  return value.length >= 11 ? `${value.slice(0, 3)}****${value.slice(-4)}` : value;
}

function uuid4() {
  return crypto.randomUUID();
}

function randomInteger(min, max) {
  return min + Math.floor(Math.random() * (max - min + 1));
}

function generateDeviceId() {
  return uuid4().replace(/-/g, '').toUpperCase();
}

function buildXDeviceInfo(deviceId, netType = 'wifi', terminalType = '8', version = CLIENT_VERSION) {
  return `{"terminalType":"${terminalType}","osVersion":"","country":"","language":"","timezone":"","deviceId":"${deviceId}","deviceName":"","appVersion":"${version}","appName":"","netType":"${netType}"}`;
}

function aesEncrypt(data, key) {
  const cipher = crypto.createCipheriv('aes-128-ecb', Buffer.from(key, 'utf8'), null);
  cipher.setAutoPadding(true);
  return Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]).toString('base64');
}

function parseExpireTimeToMillis(expireTime) {
  const raw = String(expireTime === undefined || expireTime === null ? '' : expireTime).trim();
  if (!raw) return Date.now() + TOKEN_VALID_TIME;
  if (/^\d+$/.test(raw)) {
    const numeric = Number(raw);
    // 13 位及以上视为毫秒时间戳（如 1794727897000）
    if (numeric > 1e12) return numeric;
    // 接口返回的是有效秒数（如 2592000 = 30 天），不是日期字符串
    if (numeric > 0) return Date.now() + numeric * 1000;
  }
  // 兼容 ISO 日期格式
  const parsed = Date.parse(raw);
  if (Number.isFinite(parsed)) return parsed;
  return Date.now() + TOKEN_VALID_TIME;
}

function appendParams(url, params) {
  if (!params || typeof params !== 'object') return url;
  const query = Object.keys(params)
    .filter(key => params[key] !== undefined && params[key] !== null)
    .map(key => `${key}=${encodeURIComponent(params[key])}`)
    .join('&');
  if (!query) return url;
  return `${url}${url.includes('?') ? '&' : '?'}${query}`;
}

function toArray(value) {
  return Array.isArray(value) ? value : [];
}

function stripTags(text) {
  return String(text || '').replace(/<[^>]*>/g, '');
}

function bjMonth() {
  const date = new Date(Date.now() + 8 * 3600 * 1000);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

async function requestJson(options) {
  const response = await sendRequest(options);
  if (!response) return null;
  try {
    return JSON.parse(response.text);
  } catch (error) {
    return null;
  }
}

async function sendRequest({ url, headers = {}, cookies = {}, data = null, params = null, method = 'GET', retries = 3, ua = '' }) {
  const requestHeaders = { ...headers };
  if (ua && !requestHeaders['User-Agent'] && !requestHeaders['user-agent']) {
    requestHeaders['User-Agent'] = ua;
  }
  const cookieText = Object.keys(cookies)
    .filter(key => cookies[key] !== undefined && cookies[key] !== null && cookies[key] !== '')
    .map(key => `${key}=${cookies[key]}`)
    .join('; ');
  if (cookieText) requestHeaders.Cookie = cookieText;

  const targetUrl = appendParams(url, params);
  for (let attempt = 0; attempt < retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const response = await fetch(targetUrl, {
        method: method.toUpperCase(),
        headers: requestHeaders,
        body: data === null || data === undefined ? undefined : JSON.stringify(data),
        signal: controller.signal,
        redirect: 'manual',
      });
      clearTimeout(timer);
      const text = await response.text();
      if (response.status < 400) {
        debug(text, targetUrl);
        return { status: response.status, headers: Object.fromEntries(response.headers.entries()), text };
      }
      log(`请求异常: ${targetUrl} (status=${response.status})`);
    } catch (error) {
      clearTimeout(timer);
      log(`请求异常: ${targetUrl} (${error.message})`);
    }
    if (attempt < retries - 1) await sleep(1000);
  }
  return null;
}

async function buildAuthSignHeaders() {
  const requestId = uuid4();
  const timestamp = Date.now().toString();
  const nonce = crypto.randomBytes(16).toString('hex');
  const signature = crypto.createHash('md5').update(`${AUTH_SIGN_SECRET}${requestId}${timestamp}${nonce}${AUTH_SIGN_SECRET}`).digest('hex');
  return {
    'Content-Type': 'application/json',
    'x-request-id': requestId,
    'x-timestamp': timestamp,
    'x-nonce': nonce,
    'x-signature': signature,
  };
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}



// ============ 抢兑专属常量 ============
const TARGET_SOURCE_ID = '001005';
const SM_PUBLIC_KEY = 'MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC8KHAcHbkCn5rxGgGJE+07tY+pt86D/oZ7sA51FaEBv2jgno2TI9zHJVYKJynmiKpixgwUcv93EfWIrU/p/UCs5Vu+odS3I4UBp3R7IZ1A0W01FkumAHYW2PQpMm8ueQKPLUq/idkpG/9b2JDv/qU+Ks36nbUPwlW4CjdfrV+V9QIDAQAB';
const SM_ORGANIZATION = 'FXlyfmWg2AzwbrxDKSv5';
const SM_DEVICE_PROFILE_URL = 'https://slw.h5cmpassport.com:9090/deviceprofile/v4';

// ============ 签到类 ============
class YP {
  constructor(user) {
    this.Authorization = user.Authorization;
    this.account = user.phone;
    this.authToken = extractRawToken(this.Authorization);
    this.encryptAccount = maskPhone(this.account);
    this.userLogLines = [];
    this.marketCookies = { sensors_stay_time: String(Date.now()) };
    this.marketHeaders = {};
    this.marketDeviceId = '';
    this.marketXDeviceInfo = '';
    this.jwtHeaders = { Accept: '*/*' };
    this.cookies = {};
    this.userDomainId = '';
    this.deviceToken = String(user.deviceToken || '').trim();
    this.ua = String(user.ua || '').trim();
    this.loadOrCreateMarketDeviceProfile(user.deviceId);
  }

  log(content) {
    const value = String(content);
    log(value);
    this.userLogLines.push(value);
  }

  async guard(fn) {
    try {
      return await fn();
    } catch (error) {
      this.log(`错误: ${error.message}`);
      return null;
    }
  }

  async wait(min = 1, max = 1.5) {
    await sleep((min + Math.random() * (max - min)) * 1000);
  }

  loadOrCreateMarketDeviceProfile(userDeviceId) {
    ensureStorageEntry(this.account, this.Authorization);
    this.marketDeviceId = userDeviceId || getStorageInfo(this.account).deviceId || generateDeviceId();
    this.marketXDeviceInfo = buildXDeviceInfo(this.marketDeviceId);
    patchStorage(this.account, { deviceId: this.marketDeviceId, xDeviceInfo: this.marketXDeviceInfo });
  }

  shouldRefreshAuthorization(force = false) {
    if (force) return [true, '强制刷新'];
    const stored = getStorageInfo(this.account);
    const expiresAt = Number(stored.expiresAt || 0);
    if (!stored.token) return [true, '本地无缓存Token'];
    // 旧版本把有效期写死成 72 小时，导致天数永远显示 3.0。
    // 只就地校准本地时间戳，绝不为此额外发一次刷新请求（刷新是有次数限制的）
    let effectiveExpiresAt = expiresAt;
    if (stored.expiresAtSource !== 'api' && stored.lastRefreshAt) {
      const calibrated = Number(stored.lastRefreshAt) + TOKEN_VALID_TIME;
      if (calibrated > expiresAt) {
        effectiveExpiresAt = calibrated;
        patchStorage(this.account, { expiresAt: calibrated, expiresAtSource: 'recomputed' });
      }
    }
    if (Date.now() >= effectiveExpiresAt) return [true, '缓存Token已过期'];
    const remaining = effectiveExpiresAt - Date.now();
    if (remaining <= TOKEN_REFRESH_ADVANCE) return [true, `将在 ${(remaining / 3600000).toFixed(1)} 小时后过期`];
    return [false, `Token 状态良好（剩余 ${(remaining / 86400000).toFixed(1)} 天）`];
  }

  async refreshAuthorizationToken(force = false) {
    const [needRefresh, reason] = this.shouldRefreshAuthorization(force);
    if (!needRefresh) {
      this.log(`-Authorization状态: ${reason}`);
      return true;
    }
    const data = await requestJson({
      url: 'https://user-njs.yun.139.com/user/auth/refreshToken',
      headers: {
        'Content-Type': 'application/json',
        Authorization: this.Authorization,
        'x-yun-tid': uuid4(),
        'x-yun-api-version': 'v1',
        'x-yun-module-type': '100',
        'x-yun-op-type': '1',
        'x-yun-app-channel': '10214200',
        'x-yun-client-info': '||8||||||||||||',
        'hcy-cool-flag': '1',
      },
      data: { data: aesEncrypt({ phoneNumber: this.account }, REFRESH_TOKEN_AES_KEY) },
      method: 'POST',
      retries: 1,
    });
    if (!data || (!data.success && !['0', '00', '000', '0000'].includes(String(data.code)))) {
      this.log(`-Authorization刷新失败: ${(data && (data.message || data.msg)) || '接口无响应'} (${reason})`);
      return false;
    }
    const rawToken = data.data && data.data.token;
    if (!rawToken) {
      this.log('-Authorization刷新失败: 响应缺少token');
      return false;
    }
    this.Authorization = buildAuthorization(this.account, rawToken);
    this.authToken = rawToken;
    patchStorage(this.account, {
      token: this.Authorization,
      authToken: rawToken,
      refreshed: true,
      expiresAt: parseExpireTimeToMillis(data.data.expireTime),
      expiresAtSource: 'api',
      lastRefreshAt: Date.now(),
    });
    this.log('-Authorization自动刷新成功');
    return true;
  }

  buildMarketPageUrl(sourceId = MARKET_SOURCE_ID) {
    return `${MARKET_BASE_URL}/portal/mobilecloud/index.html?path=newsignin&sourceid=${sourceId}&enableShare=1`;
  }

  buildMarketHeaders(extraHeaders = {}) {
    return {
      ...this.marketHeaders,
      Accept: '*/*',
      Referer: this.buildMarketPageUrl(),
      appVersion: `${CLIENT_VERSION}.0`,
      activityId: '{{SECRET_qhpslggq}}',
      deviceId: this.marketDeviceId,
      'x-DeviceInfo': this.marketXDeviceInfo,
      ...extraHeaders,
    };
  }

  requestMarketJson(url, { params, data, method = 'GET', retries = 3, headers = {}, dev = false } = {}) {
    // dev=true：走真机设备令牌（receiveV3 / startSignIn），去掉头部 deviceId、加 isDeviceId
    const extra = dev ? this.buildDevHeaders(headers) : this.buildMarketHeaders(headers);
    return requestJson({ url, params, data, method, retries, headers: extra, cookies: this.marketCookies, ua: this.ua });
  }

  buildDevHeaders(extra = {}) {
    const headers = { ...this.marketHeaders, ...extra };
    if (this.deviceToken) {
      delete headers.deviceId;
      headers.isDeviceId = 'true';
      headers['x-requested-with'] = 'com.chinamobile.mcloud';
    }
    return headers;
  }

  async prepareSigninCenterSession() {
    await sendRequest({ url: this.buildMarketPageUrl(), headers: this.buildMarketHeaders(), cookies: this.marketCookies, retries: 1 });
  }

  async querySpecToken(sourceId) {
    const data = await requestJson({
      url: 'https://orches.yun.139.com/orchestration/auth-rebuild/token/v1.0/querySpecToken',
      headers: { Authorization: this.Authorization, 'Content-Type': 'application/json', Accept: '*/*' },
      data: { account: this.account, toSourceId: sourceId },
      method: 'POST',
    });
    return data && data.success ? (data.data || {}).token || null : null;
  }

  async jwt() {
    const token = await this.querySpecToken('001005');
    if (!token) {
      this.log('-ck可能失效了');
      return false;
    }
    const data = await requestJson({
      url: `${MARKET_BASE_URL}/ycloud/auth-service/auth/tyrzLogin`,
      headers: { ...await buildAuthSignHeaders(), Accept: '*/*', Origin: MARKET_BASE_URL, Referer: this.buildMarketPageUrl(), activityid: '{{SECRET_qhpslggq}}', appversion: `${CLIENT_VERSION}.0`, showloading: 'true' },
      data: { token, openAccount: 0, marketName: '{{SECRET_qhpslggq}}', sourceId: MARKET_SOURCE_ID },
      method: 'POST',
      retries: 3,
    });
    if (!data || data.code !== 0 || !data.result || !data.result.token) {
      this.log(`JWT获取失败: ${(data && data.msg) || '接口无响应'}`);
      return false;
    }
    const jwtToken = data.result.token;
    this.jwtHeaders.jwtToken = jwtToken;
    this.cookies.jwtToken = jwtToken;
    this.marketHeaders.jwtToken = jwtToken;
    this.marketCookies.jwtToken = jwtToken;
    return true;
  }

  static getTodaySignState(result) {
    if (!result) return false;
    if (typeof result.todaySignIn === 'boolean') return result.todaySignIn;
    const today = new Date(Date.now() + 8 * 3600 * 1000).getUTCDate();
    const item = toArray(result.cal).find(day => day.currentMonth === 1 && Number(day.d) === today);
    if (item) return Boolean(item.s);
    return Number(result.signCount || 0) > 0;
  }

  async signinStatus() {
    await this.wait();
    await this.prepareSigninCenterSession();
    const infoUrl = `${MARKET_BASE_URL}/market/signin/page/infoV3`;
    const info = await this.requestMarketJson(infoUrl, { params: { client: 'app' } });
    if (!info || info.code !== 0) {
      this.log(`查询签到失败: ${(info && info.msg) || '接口无响应'}`);
      return false;
    }
    if (YP.getTodaySignState(info.result)) {
      this.log('✅签到: 今日已签');
      return true;
    }
    const signinParams = { client: 'app' };
    if (this.deviceToken) signinParams.deviceId = this.deviceToken;
    const signin = await this.requestMarketJson(`${MARKET_BASE_URL}/market/signin/page/startSignIn`, { params: signinParams, dev: Boolean(this.deviceToken) });
    const latest = await this.requestMarketJson(infoUrl, { params: { client: 'app' } });
    const success = Boolean((signin && signin.code === 0 && YP.getTodaySignState(signin.result)) || (latest && latest.code === 0 && YP.getTodaySignState(latest.result)));
    this.log(success ? '✅签到: 成功' : `签到失败: ${(signin && signin.msg) || '未知错误'}`);
    return success;
  }

  async receive() {
    const info = await this.requestMarketJson(`${MARKET_BASE_URL}/market/signin/page/infoV3`, { params: { client: 'app' } });
    if (!info || info.code !== 0) {
      this.log(`查询云朵失败: ${(info && info.msg) || '接口无响应'}`);
      return;
    }
    const result = info.result || {};
    const records = toArray(result.receiveList);
    let claimed = 0;
    const skipped = [];
    for (const record of records) {
      const receiveData = { client: 'app', cloudId: record.recordId, cloudType: record.cloudType || 0 };
      // deviceId 字段：有 deviceToken 用令牌（真机同款），否则退回设备号
      receiveData.deviceId = this.deviceToken || this.marketDeviceId;
      const receive = await this.requestMarketJson(`${MARKET_BASE_URL}/ycloud/signin/page/receiveV3`, {
        method: 'POST',
        data: receiveData,
        headers: { 'Content-Type': 'application/json', showLoading: 'true' },
        dev: Boolean(this.deviceToken),
      });
      if (receive && receive.code === 0) {
        claimed += (receive.result && receive.result.receive) || record.cloudNum || 0;
      } else if (receive) {
        skipped.push(`${record.cloudNum || 0}朵(${receive.msg || receive.code})`);
      }
      await sleep(300);
    }
    const latest = await this.requestMarketJson(`${MARKET_BASE_URL}/market/signin/page/infoV3`, { params: { client: 'app' } });
    const total = (latest && latest.result && latest.result.total) || result.total || 0;
    const pending = (latest && latest.result && latest.result.toReceive) || result.toReceive || 0;
    this.log(`• 云朵: 领取${claimed || 0}朵 / 当前${total}朵 / 待领取${pending}朵`);
    if (skipped.length) this.log(`• 未领到: ${skipped.join('；')}`);
  }

  // 拉取任务列表（taskListV3，App 同款）
  async taskList() {
    const data = await this.requestMarketJson(`${MARKET_BASE_URL}/ycloud/signin/task/taskListV3`, {
      method: 'POST',
      data: { marketname: 'sign_in_3', client: 1, clientVersion: CLIENT_VERSION },
      headers: { 'Content-Type': 'application/json;charset=UTF-8' },
    });
    if (!data || data.code !== 0) return [];
    return toArray(data.result);
  }

  // 点击/注册任务（key=task 通用）
  async clickTask(taskId, key = 'task') {
    return this.requestMarketJson(`${MARKET_BASE_URL}/ycloud/signin/task/click`, {
      params: { key, id: taskId },
    });
  }

  // 任务中心：遍历任务，能自动完成的就点击完成
  async taskCenter() {
    const tasks = await this.taskList();
    if (!tasks.length) {
      this.log('• 任务: 获取失败或无任务');
      return;
    }
    let done = 0;
    const manual = [];
    for (const task of tasks) {
      const id = task.id;
      const name = stripTags(task.name || '');
      const state = task.state || '';
      if (state === 'FINISH') continue; // 已完成跳过
      const stepTypes = toArray(task.stepTypeSet || []);
      // 只有「点击型」任务能脚本完成（含 click 步骤，或特殊可自动化的 id）
      const canAuto = stepTypes.includes('click')
        || id === 106   // 手动上传文件（自动建 0KB 文件）
        || id === 434   // 分享文件
        || id === 585   // AI相机
        || id === 319;  // 戳一戳
      if (!canAuto) {
        manual.push(name);
        continue;
      }
      if (id === 319) {
        // 戳一戳：可重复多次
        let ok = 0;
        for (let i = 0; i < 3; i++) {
          const r = await this.clickTask(id, 'task');
          if (r && r.code === 0) ok++;
          await sleep(200);
        }
        this.log(ok ? `• 任务「${name}」: 戳一戳 ${ok} 次` : `• 任务「${name}」: 戳一戳失败 ${(r && r.msg) || ''}`);
        if (ok) done++;
        continue;
      }
      // 通用 click 型任务
      const r = await this.clickTask(id, 'task');
      if (r && r.code === 0) {
        this.log(`• 任务「${name}」: 已完成`);
        done++;
      } else {
        // 有些任务需要 doTaskPost 上报
        manual.push(name);
      }
      await sleep(300);
    }
    if (manual.length) this.log(`• 需手动任务(${manual.length}): ${manual.join('、')}`);
    this.log(`• 任务中心: 自动完成 ${done} 个`);
  }

  // 签到翻倍：每月一次，查可领翻倍云朵
  async claimMultipleClouds() {
    const data = await this.requestMarketJson(`${MARKET_BASE_URL}/ycloud/signin/page/multiple`);
    if (!data || data.code !== 0) return;
    const result = data.result || {};
    const count = Number(result.cloudCount || 0);
    if (count > 0) this.log(`• 签到翻倍: 可领 ${count} 云朵`);
  }

  // 复活卡：漏签补卡奖励
  async claimRevivalReward() {
    const data = await this.requestMarketJson(`${MARKET_BASE_URL}/ycloud/signin/page/receiveRevivalReward`, {
      method: 'POST',
      data: {},
      retries: 2,
    });
    if (!data) return;
    if (data.code === 0) {
      const result = data.result || {};
      const reward = Number(result.rewardClouds || 0);
      if (reward) this.log(`• 复活卡: 领取 ${reward} 云朵`);
    }
  }

  // 膨胀云朵：上月备份后本月可领
  async claimTaskExpansion() {
    const data = await this.requestMarketJson(`${MARKET_BASE_URL}/ycloud/signin/page/taskExpansion`);
    if (!data || data.code !== 0) return;
    const result = data.result || {};
    const acceptDate = result.acceptDate;
    if (result.preMonthBackup && !result.curMonthBackupTaskAccept && acceptDate) {
      const r = await this.requestMarketJson(`${MARKET_BASE_URL}/ycloud/signin/page/receiveTaskExpansion`, {
        params: { acceptDate },
      });
      if (r && r.code === 0) {
        const cloudCount = (r.result && r.result.cloudCount) || '';
        this.log(`• 膨胀云朵: 领取 ${cloudCount} 云朵`);
      }
    }
  }

  // 连续备份奖励：本月备份后领取
  async claimBackupReward() {
    // 先查状态
    let info = await this.requestMarketJson(`${MARKET_BASE_URL}/market/backupgift/info`);
    if (!info || info.code !== 0) {
      // 回退老域名
      info = await this.requestMarketJson('https://caiyun.feixin.10086.cn/market/backupgift/info');
    }
    if (!info || info.code !== 0) return;
    const state = (info.result || {}).state;
    if (state === 0) {
      const r = await this.requestMarketJson(`${MARKET_BASE_URL}/market/backupgift/receive`);
      if (r && r.code === 0) {
        const got = (r.result && (r.result.result || r.result)) || '';
        this.log(`• 连续备份奖励: 领取 ${got} 云朵`);
      }
    } else if (state === -1) {
      this.log('• 连续备份: 本月未备份，无奖励');
    }
  }

  async run() {
    await this.guard(() => this.refreshAuthorizationToken());
    if (!await this.guard(() => this.jwt())) {
      failedAccounts.push(this.encryptAccount);
      this.log('❌ 登录: 未通过，需重新抓取Authorization');
      return;
    }
    await this.guard(() => this.signinStatus());
    // 先做任务（产生任务奖励），再领云朵（领到任务奖励）
    await this.guard(() => this.taskCenter());
    await this.guard(() => this.receive());
    // 额外一次性奖励（翻倍/复活卡/膨胀/备份）
    await this.guard(() => this.claimMultipleClouds());
    await this.guard(() => this.claimRevivalReward());
    await this.guard(() => this.claimTaskExpansion());
    await this.guard(() => this.claimBackupReward());
    // 领完额外奖励后，可能又有新的待领取云朵，再补领一次
    await this.guard(() => this.receive());
  }
}



// ============ 抢兑专属：设备指纹 ============
function buildDeviceProfile() {
  const uid = uuid4();
  const bj = new Date(Date.now() + 8 * 3600 * 1000);
  const stamp = bj.toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
  const smidBase = `${stamp}${crypto.createHash('md5').update(uid).digest('hex')}00`;
  const smid = `${smidBase}${crypto.createHash('md5').update(`smsk_web_${smidBase}`).digest('hex').slice(0, 14)}0`;
  const env = {
    protocol: 242,
    organization: SM_ORGANIZATION,
    appId: 'default',
    os: 'web',
    version: '3.0.0',
    sdkver: '3.0.0',
    rtype: 'all',
    smid,
    subVersion: '1.0.0',
    time: randomInteger(1800000, 5400000),
    cdp: 0,
    maxTouchPoints: 5,
    cpucount: 8,
    ye: 8,
    jq: 8,
    lo: [],
    gj: 'zh-CN',
    rr: 'Google Inc.',
    sv: 'Netscape',
    qc: 'Mozilla',
    gt: 1080,
    wy: 1080,
    cj: 2280,
    wt: randomInteger(100, 180),
    hu: ['chrome'],
    documentExist: 1,
    yi: ['location'],
    dx: 'UTF-8',
    ii: 1,
    fs: 0,
    ga: 0,
    tk: 0,
    rm: 0,
    kr: 0,
    nk: 0,
    by: 'srgb',
    xt: 1,
    vh: 0,
    xc: { red: '0' },
    incognito: {
      getDirectoryExist: 0,
      getDirectoryIncognito: 0,
      maxTouchPointsExist: 1,
      indexedDBIncognito: 0,
      openDatabaseExist: 0,
      openDatabaseIncognito: 0,
      localStorageExist: 1,
      localStorageIncognito: 0,
      promiseExist: 1,
      promiseAllSettledExist: 1,
      queryUsageAndQuotaIncognito: 0,
      webkitRequestFileSystemIncognito: 0,
      serviceWorkerExist: 1,
      indexedDBExist: 1,
      browserName: 'Chrome',
    },
    t: bj.toUTCString(),
    collectTime: randomInteger(50, 130),
  };
  return JSON.stringify({
    appId: 'default',
    organization: SM_ORGANIZATION,
    ep: crypto.publicEncrypt({ key: `-----BEGIN PUBLIC KEY-----\n${SM_PUBLIC_KEY}\n-----END PUBLIC KEY-----`, padding: crypto.constants.RSA_PKCS1_PADDING }, Buffer.from(uid)).toString('base64'),
    data: Buffer.from(JSON.stringify(env)).toString('base64'),
    os: 'web',
    encode: 1,
    compress: 0,
  });
}

async function fetchDeviceId() {
  const response = await sendRequest({
    url: SM_DEVICE_PROFILE_URL,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json;charset=UTF-8',
      Origin: MARKET_BASE_URL,
      Referer: `${MARKET_BASE_URL}/portal/mobilecloud/index.html?path=newsignin&sourceid=${MARKET_SOURCE_ID}`,
    },
    data: buildDeviceProfile(),
    retries: 1,
  });
  const result = response ? JSON.parse(response.text) : null;
  return result && result.code === 1100 && result.detail && result.detail.deviceId ? `B${result.detail.deviceId}` : '';
}



// ============ 抢兑类 ============
class Exchange {
  constructor(user) {
    this.Authorization = user.Authorization;
    this.account = user.phone;
    this.encryptAccount = maskPhone(this.account);
    this.deviceId = user.deviceId || (cache[this.account] && cache[this.account].deviceId) || '';
    this.deviceToken = String(user.deviceToken || '').trim();
    this.ua = String(user.ua || '').trim();
    this.marketCookies = {};
    this.marketHeaders = {};
    this.messages = [];
    this.exchangeSuccess = 0;
    this.exchangeSkipped = [];
    // 预热缓存：整点前提前拿好滑块偏移，整点一到直接发兑换请求
    this.warmedSlide = null;       // { puzzle, picture }
    this.warmedOffset = null;      // 已识别好的 offset
    this.warmedItems = null;       // 预热时查到的商品列表
  }

  log(content, { notify = false } = {}) {
    const text = String(content);
    log(text);
    if (notify) {
      const last = this.messages.length - 1;
      if (last >= 0 && this.messages[last].endsWith('▶')) this.messages[last] = `${this.messages[last]}\n${text}`;
      else this.messages.push(text);
    }
  }

  async guard(fn) {
    try {
      return await fn();
    } catch (error) {
      this.log(`错误: ${error.message}`);
      return null;
    }
  }

  buildMarketPageUrl() {
    return `${MARKET_BASE_URL}/portal/mobilecloud/index.html?path=newsignin&sourceid=${MARKET_SOURCE_ID}&enableShare=1`;
  }

  buildMarketHeaders(extra = {}) {
    return {
      ...this.marketHeaders,
      Accept: '*/*',
      Referer: this.buildMarketPageUrl(),
      appVersion: `${CLIENT_VERSION}.0`,
      deviceId: this.deviceId,
      ...extra,
    };
  }

  requestMarketJson(url, { params, data, method = 'GET', retries = 3, headers = {}, dev = false } = {}) {
    const extra = dev ? this.buildDevHeaders(headers) : this.buildMarketHeaders(headers);
    return requestJson({ url, params, data, method, retries, headers: extra, cookies: this.marketCookies, ua: this.ua });
  }

  buildDevHeaders(extra = {}) {
    const headers = { ...this.marketHeaders, ...extra };
    if (this.deviceToken) {
      delete headers.deviceId;
      headers.isDeviceId = 'true';
      headers['x-requested-with'] = 'com.chinamobile.mcloud';
    }
    return headers;
  }

  async querySpecToken() {
    const data = await requestJson({
      url: 'https://orches.yun.139.com/orchestration/auth-rebuild/token/v1.0/querySpecToken',
      method: 'POST',
      headers: { Authorization: this.Authorization, 'Content-Type': 'application/json', Accept: '*/*' },
      data: { account: this.account, toSourceId: TARGET_SOURCE_ID },
    });
    return data && data.success ? (data.data || {}).token || null : null;
  }

  async jwt() {
    const token = await this.querySpecToken();
    if (!token) return false;
    const data = await requestJson({
      url: `${MARKET_BASE_URL}/ycloud/auth-service/auth/tyrzLogin`,
      method: 'POST',
      headers: {
        ...await buildAuthSignHeaders(),
        Accept: '*/*',
        Origin: MARKET_BASE_URL,
        Referer: this.buildMarketPageUrl(),
        activityid: '{{SECRET_qhpslggq}}',
        appversion: `${CLIENT_VERSION}.0`,
        showloading: 'true',
      },
      data: { token, openAccount: 0, marketName: '{{SECRET_qhpslggq}}', sourceId: MARKET_SOURCE_ID },
      retries: 3,
    });
    if (!data || data.code !== 0 || !data.result || !data.result.token) return false;
    this.marketHeaders.jwtToken = data.result.token;
    this.marketCookies.jwtToken = data.result.token;
    return true;
  }

  async getCloudInfo() {
    const data = await this.requestMarketJson(`${MARKET_BASE_URL}/market/signin/page/infoV3`, { params: { client: 'app' } });
    if (!data || data.code !== 0) return;
    this.log(`• 云朵: ${data.result.total || 0}朵 / 待领取${data.result.toReceive || 0}朵`, { notify: true });
  }

  async getExchangeList() {
    const data = await this.requestMarketJson(`${MARKET_BASE_URL}/ycloud/signin/page/exchangeList`, { params: { client: 'app', clientVersion: CLIENT_VERSION } });
    if (!data || data.code !== 0) return [];
    const result = data.result || {};
    const items = [];
    for (const key of Object.keys(result)) {
      if (!Array.isArray(result[key])) continue;
      for (const item of result[key]) {
        if (item && item.prizeId !== undefined) items.push({ ...item, groupId: item.groupId !== undefined ? item.groupId : key });
      }
    }
    return items.sort((a, b) => (Number(a.groupId) - Number(b.groupId)) || (Number(b.dailyRemainderCount || 0) - Number(a.dailyRemainderCount || 0)));
  }

  async getSlide() {
    const data = await this.requestMarketJson(`${MARKET_BASE_URL}/ycloud/auth-service/slide/getSlide`, {
      method: 'POST',
      data: {},
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    });
    if (!data || data.code !== 0 || !data.result) return null;
    return { puzzle: data.result.puzzle, picture: data.result.picture };
  }

  async exchangePrize(prizeId, prizeName) {
    const label = prizeName || prizeId;
    const maxAttempts = 4;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      let offset = null;
      // 优先用预热好的 offset，避免整点后还去取图+识别
      if (attempt === 1 && this.warmedOffset !== null) {
        offset = this.warmedOffset;
      } else {
        const slide = await this.getSlide();
        if (!slide) {
          this.log(`• 兑换: ${label} 滑块获取失败 (第${attempt}/${maxAttempts}次)`);
        } else {
          offset = estimateSlideOffset(slide);
          if (offset === null) this.log(`• 兑换: ${label} 滑块识别失败 (第${attempt}/${maxAttempts}次)`);
        }
        if (offset === null) {
          if (attempt < maxAttempts) await sleep(800 + randomInteger(0, 400));
          continue;
        }
      }
      const puzzleOffset = Math.max(0, offset + randomInteger(-2, 2));
      const exchangeData = { prizeId: Number(prizeId), client: 'app', clientVersion: CLIENT_VERSION, puzzleOffset, smsCode: '' };
      exchangeData.deviceId = this.deviceToken || this.deviceId;
      const data = await this.requestMarketJson(`${MARKET_BASE_URL}/ycloud/signin/page/exchangeV3`, {
        method: 'POST',
        data: exchangeData,
        headers: { 'Content-Type': 'application/json', isdeviceId: 'true' },
        dev: Boolean(this.deviceToken),
      });
      if (data && data.code === 0) {
        this.log(`• 兑换: 成功 ${data.result.prizeName || prizeName}`, { notify: true });
        return true;
      }
      const msg = (data && data.msg) || '接口无响应';
      const isVerifyError = /验证|滑块/.test(String(msg)) || /puzzle/i.test(String(msg));
      this.log(`• 兑换: ${label} 失败 (${msg}) 第${attempt}/${maxAttempts}次 offset=${puzzleOffset}`);
      if (!isVerifyError) {
        this.log(`• 兑换: ${label} 失败 (${msg})`, { notify: true });
        return false;
      }
      if (attempt < maxAttempts) await sleep(900 + randomInteger(0, 500));
    }
    this.log(`• 兑换: ${label} 放弃 (连续${maxAttempts}次未通过)`, { notify: true });
    return false;
  }

  async queryReceivedPrizes() {
    const data = await this.requestMarketJson(`${MARKET_BASE_URL}/ycloud/prizeApi/checkPrize/getUserPrizeLogPageV2`, { params: { currPage: 1, pageSize: 100 } });
    if (!data || data.code !== 0) return;
    const list = (data.result && data.result.result) || [];
    const pending = list.filter(item => item.flag === 1);
    if (pending.length) {
      this.log(`• 待领取奖品: ${pending.map(item => item.prizeName).join('、')}`, { notify: true });
      // 逐个领取待领取奖品
      for (const item of pending) {
        await this.claimPrize(item);
      }
    }
  }

  // 领取单个奖品（acceptPrizeV2）
  async claimPrize(item) {
    const oid = item.oid || item.oId || item.orderId;
    const type = Number(item.type || item.prizeType || 0);
    if (!oid) {
      this.log(`• 领取「${item.prizeName}」: 缺少订单ID，无法领取`, { notify: true });
      return;
    }
    const body = { oid, app: 0, sendDefaultSms: true, source: 'cloudItem' };
    // 特定类型需要 extInfo（1028 空间礼物 / 1029 需要短信）
    if (type === 1028) {
      body.extInfo = { busiSerial: item.busiSerial || item.extInfo?.busiSerial || '' };
    } else if (type === 1029) {
      body.extInfo = { smsSeq: item.smsSeq || '', orderId: item.orderId || oid };
    }
    const data = await this.requestMarketJson(`${MARKET_BASE_URL}/ycloud/prize/api/acceptPrizeV2`, {
      method: 'POST',
      data: body,
      headers: { 'Content-Type': 'application/json', isDeviceId: 'true', showLoading: 'true' },
      dev: Boolean(this.deviceToken),
    });
    if (data && data.code === 0) {
      this.log(`• 领取「${item.prizeName}」: 成功`, { notify: true });
    } else {
      const msg = (data && (data.msg || data.message)) || '接口无响应';
      this.log(`• 领取「${item.prizeName}」: 失败 (${msg})`, { notify: true });
    }
  }

  async run() {
    const items = this.warmedItems || await this.getExchangeList();
    const ids = this.prizeIds || [];
    if (!ids.length) {
      const listing = formatExchangeProducts(items) || '暂无可查询商品';
      log(`• 商品(${items.length}):\n${listing}`);
      this.messages.push(`• 商品(${items.length}):\n${listing}`);
      await this.queryReceivedPrizes();
      return;
    }
    for (const prizeId of ids) {
      const item = items.find(value => String(value.prizeId) === String(prizeId));
      if (!item) {
        this.log(`• 商品: ${prizeId} 不在当前列表`);
        continue;
      }
      if ((item.dailyRemainderCount || 0) <= 0) {
        this.exchangeSkipped.push(`${item.prizeName}(已抢光)`);
        continue;
      }
      if (await this.exchangePrize(prizeId, item.prizeName)) this.exchangeSuccess++;
      await sleep(randomInteger(2000, 4000));
    }
    this.messages.push(`• 抢兑: 成功${this.exchangeSuccess}个${this.exchangeSkipped.length ? ` / 跳过${this.exchangeSkipped.join('、')}` : ''}`);
    await this.queryReceivedPrizes();
  }

  // 预热阶段：整点前把登录、查库存、滑块识别全做完，整点一到只发兑换请求
  async preheat(prizeIds) {
    this.log('🔥 预热开始：登录 + 查库存 + 预取滑块');
    await this.getCloudInfo();
    this.warmedItems = await this.getExchangeList();
    const target = prizeIds.map(id => this.warmedItems.find(v => String(v.prizeId) === String(id))).filter(Boolean);
    const hasStock = target.some(item => (item.dailyRemainderCount || 0) > 0);
    if (!hasStock) {
      this.log(`• 预热: 目标商品当前无库存（${target.map(i => i.prizeName).join('、') || '无'}），整点后仍会尝试`);
    }
    // 预取滑块并识别 offset
    try {
      const slide = await this.getSlide();
      if (slide) {
        const offset = estimateSlideOffset(slide);
        if (offset !== null) {
          this.warmedSlide = slide;
          this.warmedOffset = offset;
          this.log(`• 预热: 滑块已识别 offset=${offset}`);
        } else {
          this.log('• 预热: 滑块识别失败，整点后重试');
        }
      } else {
        this.log('• 预热: 滑块获取失败，整点后重试');
      }
    } catch (e) {
      this.log(`• 预热: 滑块异常 ${e.message}，整点后重试`);
    }
    this.log('🔥 预热完成，等待整点');
  }
}

// 滑块识别：PNG 解码（zlib inflate + 反滤波）+ 掩码 NCC 凹槽定位
// 内联自 work/slideoffset.module.js，日志经 nccLog 转接到 log()


// ============ 抢兑专属：滑块识别 + 商品格式化 ============
function nccLog(message) {
  log(message);
}

function SlideOffset(puzzleB64, pictureB64) { function log(msg) { nccLog('[NCC] ' + msg); } function b64decode(str) { var ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'; var map = new Int16Array(256); var i; for (i = 0; i < 256; i++) map[i] = -1; for (i = 0; i < 64; i++) map[ABC.charCodeAt(i)] = i; var out = new Uint8Array(((str.length / 4) | 0) * 3 + 4); var o = 0, group = 0, gc = 0; for (i = 0; i < str.length; i++) { var c = str.charCodeAt(i); if (c === 61) continue; var v = c < 256 ? map[c] : -1; if (v < 0) continue; group = (group << 6) | v; gc++; if (gc === 4) { out[o++] = (group >> 16) & 255; out[o++] = (group >> 8) & 255; out[o++] = group & 255; group = 0; gc = 0; } } if (gc === 2) { out[o++] = (group >> 4) & 255; } else if (gc === 3) { out[o++] = (group >> 10) & 255; out[o++] = (group >> 2) & 255; } return out.subarray(0, o); } function inflate(data, start) { if (start + 2 > data.length) throw new Error('zlib too short'); var cmf = data[start]; if ((cmf & 0x0f) !== 8) throw new Error('bad compression method'); var d = data, p = start + 2, bitBuf = 0, bitCnt = 0; var out = new Uint8Array(Math.max(1024, d.length * 4)); var olen = 0; function getBit() { if (bitCnt === 0) { if (p >= d.length) throw new Error('inflate: unexpected end of input'); bitBuf = d[p++]; bitCnt = 8; } var b = bitBuf & 1; bitBuf >>= 1; bitCnt--; return b; } function getBits(n) { var v = 0; for (var i = 0; i < n; i++) v |= getBit() << i; return v; } function need(n) { if (olen + n <= out.length) return; var cap = out.length; while (cap < olen + n) cap *= 2; var no = new Uint8Array(cap); no.set(out.subarray(0, olen)); out = no; } function buildHuff(lengths, n) { var i, maxLen = 0; for (i = 0; i < n; i++) if (lengths[i] > maxLen) maxLen = lengths[i]; if (maxLen > 15) throw new Error('code length too long'); if (maxLen === 0) return { counts: null, offsets: null, symbols: null, maxLen: 0 }; var counts = new Int32Array(maxLen + 1); for (i = 0; i < n; i++) counts[lengths[i]]++; counts[0] = 0; var offs = new Int32Array(maxLen + 1), code = 0; for (i = 1; i <= maxLen; i++) { offs[i] = code; code += counts[i]; } var symbols = new Int32Array(code); var cur = new Int32Array(maxLen + 1); for (i = 1; i <= maxLen; i++) cur[i] = offs[i]; for (i = 0; i < n; i++) { var l = lengths[i]; if (l) symbols[cur[l]++] = i; } return { counts: counts, offsets: offs, symbols: symbols, maxLen: maxLen }; } function decodeSym(h) { if (h.maxLen === 0) throw new Error('empty huffman table'); var code = 0, first = 0, len; for (len = 1; len <= h.maxLen; len++) { code |= getBit(); var cnt = h.counts[len]; if (code - first < cnt) return h.symbols[h.offsets[len] + (code - first)]; first = (first + cnt) << 1; code <<= 1; } throw new Error('invalid huffman code'); } var LENS = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258]; var LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0]; var DISTS = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577]; var DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13]; var CLORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]; var lit = null, dist = null, isFinal = false; do { isFinal = getBit() === 1; var type = getBits(2); if (type === 0) { bitCnt = 0; var len = getBits(16); getBits(16); if (p + len > d.length) throw new Error('stored block truncated'); need(len); out.set(d.subarray(p, p + len), olen); p += len; olen += len; } else { if (type === 1) { var fl = new Int32Array(288), i; for (i = 0; i < 144; i++) fl[i] = 8; for (i = 144; i < 256; i++) fl[i] = 9; for (i = 256; i < 280; i++) fl[i] = 7; for (i = 280; i < 288; i++) fl[i] = 8; var fd = new Int32Array(30); for (i = 0; i < 30; i++) fd[i] = 5; lit = buildHuff(fl, 288); dist = buildHuff(fd, 30); } else if (type === 2) { var hlit = getBits(5) + 257, hdist = getBits(5) + 1, hclen = getBits(4) + 4; if (hlit > 288 || hdist > 32) throw new Error('bad dynamic header'); var clens = new Int32Array(19); var k; for (k = 0; k < hclen; k++) clens[CLORDER[k]] = getBits(3); var cl = buildHuff(clens, 19); var lengths = new Int32Array(hlit + hdist); var t = 0; while (t < hlit + hdist) { var sym = decodeSym(cl); var rep = 0, val = 0; if (sym < 16) { lengths[t++] = sym; continue; } else if (sym === 16) { val = t > 0 ? lengths[t - 1] : 0; rep = 3 + getBits(2); } else if (sym === 17) { rep = 3 + getBits(3); } else { rep = 11 + getBits(7); } if (t + rep > hlit + hdist) throw new Error('length overflow'); for (k = 0; k < rep; k++) lengths[t++] = val; } lit = buildHuff(lengths.subarray(0, hlit), hlit); dist = buildHuff(lengths.subarray(hlit), hdist); } else { throw new Error('bad block type'); } for (;;) { var s = decodeSym(lit); if (s === 256) break; if (s < 256) { need(1); out[olen++] = s; } else { var li = s - 257; if (li >= 29) throw new Error('bad length symbol'); var nlen = LENS[li] + getBits(LEXT[li]); var ds = decodeSym(dist); if (ds >= 30) throw new Error('bad distance symbol'); var dd = DISTS[ds] + getBits(DEXT[ds]); if (dd > olen) throw new Error('distance beyond output'); need(nlen); var from = olen - dd; for (k = 0; k < nlen; k++) out[olen++] = out[from + k]; } } } } while (!isFinal); return out.subarray(0, olen); } function pngDecode(bytes) { var SIG = [137, 80, 78, 71, 13, 10, 26, 10]; if (bytes.length < 8) throw new Error('png: too short'); var i; for (i = 0; i < 8; i++) if (bytes[i] !== SIG[i]) throw new Error('png: bad signature'); var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); var w = 0, h = 0, bd = 0, ct = -1, interlace = -1; var plte = null, trns = null; var idatParts = [], idatLen = 0; var p = 8, haveIhdr = false, done = false; while (!done && p + 8 <= bytes.length) { var clen = dv.getUint32(p); p += 4; var t1 = bytes[p], t2 = bytes[p + 1], t3 = bytes[p + 2], t4 = bytes[p + 3]; p += 4; if (p + clen > bytes.length) throw new Error('png: chunk truncated'); if (t1 === 73 && t2 === 72 && t3 === 68 && t4 === 82) { w = dv.getUint32(p); h = dv.getUint32(p + 4); bd = bytes[p + 8]; ct = bytes[p + 9]; interlace = bytes[p + 12]; haveIhdr = true; if (w <= 0 || h <= 0) throw new Error('png: bad size'); if (bd === 16) throw new Error('png: bitDepth 16 unsupported'); if (interlace !== 0) throw new Error('png: interlace unsupported'); } else if (t1 === 80 && t2 === 76 && t3 === 84 && t4 === 69) { plte = bytes.subarray(p, p + clen); } else if (t1 === 116 && t2 === 82 && t3 === 78 && t4 === 83) { trns = bytes.subarray(p, p + clen); } else if (t1 === 73 && t2 === 68 && t3 === 65 && t4 === 84) { idatParts.push(bytes.subarray(p, p + clen)); idatLen += clen; } else if (t1 === 73 && t2 === 69 && t3 === 78 && t4 === 68) { done = true; } p += clen + 4; } if (!haveIhdr || idatLen === 0) throw new Error('png: missing IHDR/IDAT'); if (ct !== 0 && ct !== 2 && ct !== 3 && ct !== 4 && ct !== 6) throw new Error('png: bad colorType'); if (ct !== 3 && bd !== 8) throw new Error('png: unsupported bitDepth'); if (ct === 3 && bd !== 1 && bd !== 2 && bd !== 4 && bd !== 8) throw new Error('png: unsupported palette bitDepth'); if (ct === 3 && (!plte || plte.length < 3)) throw new Error('png: palette without PLTE'); var comp = new Uint8Array(idatLen); var q = 0; for (i = 0; i < idatParts.length; i++) { comp.set(idatParts[i], q); q += idatParts[i].length; } var raw = inflate(comp, 0); var chn = ct === 0 || ct === 3 ? 1 : ct === 2 ? 3 : ct === 4 ? 2 : 4; var stride = (w * chn * bd + 7) >> 3; var bpp = Math.max(1, (chn * bd + 7) >> 3); var expect = (stride + 1) * h; if (raw.length < expect) throw new Error('png: incomplete scanline data'); var out = new Uint8Array(w * h * 4); var prev = new Uint8Array(stride), cur = new Uint8Array(stride); var rp = (stride + 1) * h; var y, x; for (y = 0; y < h; y++) { var base = y * (stride + 1); var f = raw[base]; var line = raw.subarray(base + 1, base + 1 + stride); if (f === 0) { cur.set(line); } else if (f === 1) { for (x = 0; x < stride; x++) cur[x] = (line[x] + (x >= bpp ? cur[x - bpp] : 0)) & 255; } else if (f === 2) { for (x = 0; x < stride; x++) cur[x] = (line[x] + prev[x]) & 255; } else if (f === 3) { for (x = 0; x < stride; x++) { var a = x >= bpp ? cur[x - bpp] : 0; cur[x] = (line[x] + ((a + prev[x]) >> 1)) & 255; } } else if (f === 4) { for (x = 0; x < stride; x++) { var aa = x >= bpp ? cur[x - bpp] : 0; var bb = prev[x]; var cc = x >= bpp ? prev[x - bpp] : 0; var sa = bb - cc, sb = aa - cc; var pa = Math.abs(sa), pb = Math.abs(sb), pc = Math.abs(sa + sb); var pr = (pa <= pb && pa <= pc) ? aa : (pb <= pc) ? bb : cc; cur[x] = (line[x] + pr) & 255; } } else { throw new Error('png: bad filter type'); } var ob = y * w * 4; if (ct === 6) { for (x = 0; x < w; x++) { var s4 = x * 4; out[ob + x * 4] = cur[s4]; out[ob + x * 4 + 1] = cur[s4 + 1]; out[ob + x * 4 + 2] = cur[s4 + 2]; out[ob + x * 4 + 3] = cur[s4 + 3]; } } else if (ct === 2) { for (x = 0; x < w; x++) { var s3 = x * 3; out[ob + x * 4] = cur[s3]; out[ob + x * 4 + 1] = cur[s3 + 1]; out[ob + x * 4 + 2] = cur[s3 + 2]; out[ob + x * 4 + 3] = 255; } } else if (ct === 0) { for (x = 0; x < w; x++) { out[ob + x * 4] = cur[x]; out[ob + x * 4 + 1] = cur[x]; out[ob + x * 4 + 2] = cur[x]; out[ob + x * 4 + 3] = 255; } } else if (ct === 4) { for (x = 0; x < w; x++) { out[ob + x * 4] = cur[x * 2]; out[ob + x * 4 + 1] = cur[x * 2]; out[ob + x * 4 + 2] = cur[x * 2]; out[ob + x * 4 + 3] = cur[x * 2 + 1]; } } else { var mask = (1 << bd) - 1; for (x = 0; x < w; x++) { var idx; if (bd === 8) idx = cur[x]; else idx = (cur[(x * bd) >> 3] >> (8 - bd - (x * bd & 7))) & mask; var pi = idx * 3; var r = pi + 2 < plte.length ? plte[pi] : 0; var g = pi + 2 < plte.length ? plte[pi + 1] : 0; var b = pi + 2 < plte.length ? plte[pi + 2] : 0; var al = trns && idx < trns.length ? trns[idx] : 255; out[ob + x * 4] = r; out[ob + x * 4 + 1] = g; out[ob + x * 4 + 2] = b; out[ob + x * 4 + 3] = al; } } prev.set(cur); } return { w: w, h: h, data: out }; } try { var puzzle = decodeImg(puzzleB64); var picture = decodeImg(pictureB64); function decodeImg(b64) { var s = String(b64); var head = s.length > 100 ? s.slice(0, 100) : s; if (head.indexOf(',') >= 0) s = s.split(',', 2)[1]; return pngDecode(b64decode(s)); } var pz = puzzle, bg = picture; var Hb = bg.h, Wb = bg.w; var maskFull = new Uint8Array(pz.w * pz.h); var any = false; var xx, yy2, idx; for (yy2 = 0; yy2 < pz.h; yy2++) { for (xx = 0; xx < pz.w; xx++) { if (pz.data[(yy2 * pz.w + xx) * 4 + 3] > 128) { maskFull[yy2 * pz.w + xx] = 1; any = true; } } } if (!any) { log('拼图块无实体像素'); return null; } var y0 = pz.h, y1 = -1, x0 = pz.w, x1 = -1; for (yy2 = 0; yy2 < pz.h; yy2++) { for (xx = 0; xx < pz.w; xx++) { if (maskFull[yy2 * pz.w + xx]) { if (yy2 < y0) y0 = yy2; if (yy2 > y1) y1 = yy2; if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; } } } y1 = y1 + 1; x1 = x1 + 1; var ph = y1 - y0, pw = x1 - x0; if (ph > Hb || pw > Wb || y0 + ph > Hb) { log('拼图块尺寸异常'); return null; } var mIdx = new Int32Array(ph * pw); var n = 0; for (yy2 = 0; yy2 < ph; yy2++) { var rowb = (y0 + yy2) * pz.w; for (xx = 0; xx < pw; xx++) { if (maskFull[(rowb + x0 + xx)]) mIdx[n++] = yy2 * pw + xx; } } if (n < 100) { log('拼图块实体过小'); return null; } var pieceR = new Float64Array(n), pieceG = new Float64Array(n), pieceB = new Float64Array(n); var sumR = 0, sumG = 0, sumB = 0; for (idx = 0; idx < n; idx++) { var mi = mIdx[idx]; var py = y0 + ((mi / pw) | 0), px = x0 + (mi % pw); var o = (py * pz.w + px) * 4; var r = pz.data[o], g = pz.data[o + 1], b = pz.data[o + 2]; pieceR[idx] = r; pieceG[idx] = g; pieceB[idx] = b; sumR += r; sumG += g; sumB += b; } var tMeanR = sumR / n, tMeanG = sumG / n, tMeanB = sumB / n; var tR = new Float64Array(n), tG = new Float64Array(n), tB = new Float64Array(n); var tNormSq = 0; for (idx = 0; idx < n; idx++) { tR[idx] = pieceR[idx] - tMeanR; tG[idx] = pieceG[idx] - tMeanG; tB[idx] = pieceB[idx] - tMeanB; tNormSq += tR[idx] * tR[idx] + tG[idx] * tG[idx] + tB[idx] * tB[idx]; } var tNorm = Math.sqrt(tNormSq); if (tNorm < 1e-6) { log('拼图块内容全平'); return null; } var scores = new Float64Array(Wb - pw + 1); var valid = new Uint8Array(Wb - pw + 1); var bufR = new Float64Array(n), bufG = new Float64Array(n), bufB = new Float64Array(n); var bestScore = -Infinity, bestX = -1, anyScore = false; var maxX = Wb - pw; for (var x = 0; x <= maxX; x++) { var psR = 0, psG = 0, psB = 0; for (idx = 0; idx < n; idx++) { var mi2 = mIdx[idx]; var by = y0 + ((mi2 / pw) | 0); var bx = x + (mi2 % pw); var bo = (by * Wb + bx) * 4; var vR = bg.data[bo], vG = bg.data[bo + 1], vB = bg.data[bo + 2]; bufR[idx] = vR; bufG[idx] = vG; bufB[idx] = vB; psR += vR; psG += vG; psB += vB; } var pMeanR = psR / n, pMeanG = psG / n, pMeanB = psB / n; var pNormSq = 0, dot = 0; for (idx = 0; idx < n; idx++) { var cR = bufR[idx] - pMeanR, cG = bufG[idx] - pMeanG, cB = bufB[idx] - pMeanB; pNormSq += cR * cR + cG * cG + cB * cB; dot += tR[idx] * cR + tG[idx] * cG + tB[idx] * cB; } var pNorm = Math.sqrt(pNormSq); if (pNorm < 1e-6) continue; var s = dot / (tNorm * pNorm); scores[x] = s; valid[x] = 1; if (!anyScore || s > bestScore || (s === bestScore && x > bestX)) { bestScore = s; bestX = x; anyScore = true; } } if (!anyScore) { log('背景全平'); return null; } var second = null, secondX = -1; for (x = 0; x <= maxX; x++) { if (!valid[x] || Math.abs(x - bestX) <= 10) continue; var sv = scores[x]; if (second === null || sv > second || (sv === second && x > secondX)) { second = sv; secondX = x; } } if (second === null) second = 0.0; var margin = bestScore - second; var offset = bestX - x0; log('凹槽x=' + bestX + ' score=' + bestScore.toFixed(3) + ' 次峰margin=' + margin.toFixed(3) + ' 实体左=' + x0 + ' → offset=' + offset); if (bestScore < 0.35 || margin < 0.08) log('置信度偏低，结果可能不准'); if (offset < 0 || offset > Wb) { log('offset 异常 ' + offset); return null; } return offset | 0; } catch (e) { log('异常 ' + e); return null; } }

function estimateSlideOffset(slide) {
  if (!slide || !slide.puzzle || !slide.picture) return null;
  return SlideOffset(slide.puzzle, slide.picture);
}

function formatExchangeProducts(items, columns = 2) {
  if (!Array.isArray(items) || !items.length) return '';
  const inStock = items.filter(item => (Number(item.dailyRemainderCount) || 0) > 0);
  const soldOut = items.length - inStock.length;
  const cell = item => `${item.prizeId} ${item.prizeName || '未命名'} (余${item.dailyRemainderCount || 0})`;
  const lines = [];
  for (let index = 0; index < inStock.length; index += columns) {
    lines.push(inStock.slice(index, index + columns).map(cell).join('  |  '));
  }
  if (soldOut) lines.push(`(另有 ${soldOut} 个已抢光)`);
  return lines.join('\n');
}



// ============ 抢兑专属：账号执行 ============
// 创建 Exchange 实例（登录 + 设备指纹），供预热和抢兑复用
async function createExchange(user, prizeIds) {
  const account = user.phone || extractPhoneFromAuthorization(user.Authorization);
  const Authorization = normalizeAuthorization((cache[account] && cache[account].token) || user.Authorization);
  if (!account || !Authorization) {
    messages.push(`❌ 账号无效: ${maskPhone(account) || '未知'}`);
    return null;
  }
  const instance = new Exchange({ ...user, phone: account, Authorization, deviceId: await fetchDeviceId() || user.deviceId });
  instance.prizeIds = prizeIds || [];
  if (!await instance.guard(() => instance.jwt())) {
    failedAccounts.push(instance.encryptAccount);
    messages.push(`❌ 登录: ${instance.encryptAccount} 未通过`);
    return null;
  }
  return instance;
}

// 兼容旧调用：非预热模式直接跑完整抢兑流程
async function runAccount(user, prizeIds) {
  const instance = await createExchange(user, prizeIds);
  if (!instance) return;
  await instance.guard(() => instance.run());
  messages.push(`🔹 账号 ${instance.encryptAccount}\n${instance.messages.join('\n')}`);
}



// ============ 抢兑专属：预热 ============
// 计算距离最近抢兑整点（0/10/16 点）的毫秒数；已过或太远返回 -1
function delayUntilExchangeSlot(now = new Date()) {
  const slots = [0, 10, 16].map(hour => {
    const date = new Date(now);
    date.setHours(hour, 0, 0, 0);
    return date.getTime();
  });
  const next = slots.find(timestamp => timestamp >= now.getTime());
  if (next === undefined) return -1;
  const diff = next - now.getTime();
  // 只处理「距离整点在 3 分钟以内」的情况（预热窗口），太远说明不是预热触发
  return diff <= 3 * 60 * 1000 ? diff : -1;
}

function shouldDelayToExchangeSlot(now = new Date()) {
  return delayUntilExchangeSlot(now) >= 0;
}



async function main() {
  const mode = String(process.env.YDYP_MODE || process.env.ydyp_mode || 'sign').trim().toLowerCase();
  const rawAuth = process.env.YDYP_AUTH || process.env.ydyp_data || '';
  const accounts = parseYdypAccounts(rawAuth);
  log(`移动云盘 v${SCRIPT_VERSION} (模式: ${mode})`);
  if (!accounts.length) throw new Error('未找到 YDYP_AUTH 变量 ❌');
  log(`🌀 找到 ${accounts.length} 个账号`);

  const exchangePrizeIds = () => String(process.env.YDYP_EXCHANGE_PRIZES || process.env.ydyp_exchange_prizes || '').split(/[,，\s]+/).filter(Boolean);

  if (mode === 'exchange') {
    const ids = exchangePrizeIds();
    log(`商品ID: ${ids.join(',') || '(仅查询)'}`);

    // 预热窗口：如果距离整点 ≤ 3 分钟且未开启 FORCE_RUN，先做预热（登录+查库存+预取滑块）
    const delay = FORCE_RUN ? -1 : delayUntilExchangeSlot();
    if (delay >= 0) {
      log(`🔥 预热模式：距整点 ${Math.round(delay / 1000)} 秒`);
      const prepared = [];
      for (const user of accounts) {
        const instance = await createExchange(user, ids);
        if (instance) {
          await instance.guard(() => instance.preheat(ids));
          prepared.push(instance);
        }
      }
      // 睡到整点前 300ms（留网络余量），然后立即抢兑
      const remaining = delayUntilExchangeSlot();
      if (remaining > 300) await sleep(remaining - 300);
      log(`⚡ 整点到，开始抢兑`);
      for (const instance of prepared) {
        await instance.guard(() => instance.run());
        messages.push(`🔹 账号 ${instance.encryptAccount}\n${instance.messages.join('\n')}`);
      }
      await notify('移动云盘商品抢兑', [failedAccounts.length ? `❌ 失效账号: ${failedAccounts.join('、')}` : '', ...messages].filter(Boolean).join('\n'));
      return;
    }

    // 非预热窗口（手动触发或已过整点）：直接抢兑
    for (let index = 0; index < accounts.length; index++) {
      log(`\n-------- 账号 ${index + 1}/${accounts.length} --------`);
      await runAccount(accounts[index], ids);
      if (index < accounts.length - 1) await sleep(randomInteger(1000, 3000));
    }
    await notify('移动云盘商品抢兑', [failedAccounts.length ? `❌ 失效账号: ${failedAccounts.join('、')}` : '', ...messages].filter(Boolean).join('\n'));
    return;
  }

  for (let index = 0; index < accounts.length; index++) {
    log(`\n======== ▷ 第 ${index + 1} 个账号 ◁ ========`);
    const yp = new YP(accounts[index]);
    await yp.guard(() => yp.run());
    if (yp.userLogLines.length) taskLogs.push(`【账号 ${index + 1} · ${yp.encryptAccount}】\n${yp.userLogLines.join('\n')}`);
    if (index < accounts.length - 1) await sleep(1000 + Math.floor(Math.random() * 2000));
  }
  if (failedAccounts.length) messages.push(`❌ 失效账号: ${failedAccounts.join('、')}`);
  if (taskLogs.length) messages.push(taskLogs.join('\n\n'));
  await notify('移动云盘签到', messages.join('\n').trim());

  if (mode === 'all') {
    const ids = exchangePrizeIds();
    for (let index = 0; index < accounts.length; index++) {
      log(`\n-------- 抢兑 账号 ${index + 1}/${accounts.length} --------`);
      await runAccount(accounts[index], ids);
    }
  }
}


function loadNotifier() {
  for (const candidate of ['./sendNotify', './utils/sendNotify']) {
    try {
      const mod = require(candidate);
      if (mod && typeof mod.sendNotify === 'function') return mod;
    } catch (error) { /* 该位置没有 sendNotify，继续找下一个 */ }
  }
  return null;
}

async function notify(title, message) {
  if (!message) return;
  log(`\n----- ${title} -----\n${message}`);
  const notifier = loadNotifier();
  if (!notifier) {
    log('(未安装 sendNotify，本次仅输出日志；在青龙「通知设置」里配好推送即可收到)');
    return;
  }
  try {
    await notifier.sendNotify(title, message);
  } catch (error) {
    log(`(推送失败: ${String(error && error.message || error).split('\n')[0]}；完整结果见上方日志)`);
  }
}

export { parseYdypAccounts, normalizeAuthorization, extractPhoneFromAuthorization, parseExpireTimeToMillis };

if (process.env.NODE_ENV !== 'test' && typeof $done === 'undefined') {
  main().catch(error => {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  });
}
if (typeof $done !== 'undefined') {
  main().catch(error => {
    console.error(error.stack || error.message);
  }).finally(() => $done({}));
}
