/**
 * 网易 · 第五人格 小程序福利自动领取（青龙面板专版 · 三合一）
 *
 * 覆盖两套独立后端（appid 不同，认证头不同）：
 *   ┌─ A. 网易大神小程序（wx53eacbe0d8a7a95a）—— 认证头 GL-Token
 *   │     1. 月度礼包（三选一）
 *   │     2. 月礼包领碎片（task 任务链，按等级自动匹配）
 *   │     3. 周礼包抽奖（查询 + 执行）
 *   │     4. 看视频领碎片
 *   └─ B. 第五人格社区小程序（wx6a38cbb9e1881e51）—— 认证头 wxToken
 *         5. 每日签到 + 福利一键领取
 *         6. 分享抽奖（access_token 由 wxToken 自动自愈）
 *
 * cron 建议：0 8 * * * （每天跑一次；月/周/日周期脚本内部幂等判断，已领自动跳过）
 * tag: 网易第五人格
 *
 * ============================================================
 * 环境变量：
 *   DS_AUTH （A套）：GL-Token 或 URS token（推荐，可全自动自愈）
 *     - 填 GL-Token（32位hex）：直接用作请求头，失效后尝试用缓存的 URS token 自愈
 *     - 填 URS token（抓 base/wx/login 请求体的 ursAuthInfo.token）：首次跑直接换 GL-Token
 *     - 多账号用 & 或换行分隔；可用「token#备注」加标签
 *   DS_WX_TOKEN （B套）：wxToken（JWT），自动换 access_token；多账号用 & 或换行
 *   DS_YYB_SERVER （A套自愈·选填）：YYB-Go 协议服务地址，形如 http://IP:8000
 *     - 配置后 A 套失效时可自动取微信 code 完成自愈（推荐）
 *   DS_YYB_REF （A套自愈·选填）：YYB-Go 账号引用（id/uin/openid），取码用
 *     - 留空时自动取第一个在线账号
 *   DS_ROLE_ID （A套·选填）：角色ID，默认自动从 getOftenUseRole 获取
 *   DS_SERVER （A套·选填）：服务器，默认自动获取
 *   DS_MONTH_PRIZE_INDEX （选填）：月礼包三选一下标 0/1/2，默认 1 = 碎片*40+窥镜*5
 *   DS_DO_DRAW （选填）：周礼包抽奖是否真正执行 true/false，默认 false（保守）
 *   DS_SHARE_LOOP （选填）：分享抽奖最多循环轮数，默认 1
 *   DS_DEBUG （选填）：true 输出接口响应详情
 *
 * ⚠️ 关于 token 自愈（重要）：
 *   - A 套：URS token + 微信 wxLoginCode → base/wx/login → 新 GL-Token + 新 URS token。
 *     wxLoginCode 从 YYB-Go 取（DS_YYB_SERVER），URS token 每次滚动更新缓存，
 *     实现全自动续期（前提：DS_YYB_SERVER 已配好、账号已扫码授权）。
 *   - B 套：wxToken → get_code → wxMiniLogin → access_token（每次运行自愈）。
 */

const fs = require('fs');
const https = require('https');
const http = require('http');
const crypto = require('crypto');
const path = require('path');

// ============================================================
// 常量（从抓包提取，活动未变时无需改动）
// ============================================================

// --- A 套：网易大神小程序 ---
const A_APP_ID = 'wx53eacbe0d8a7a95a';
const A_APP_KEY = 'h55';
const A_SQUARE_ID = '5bed3a66d5456863cff33f8a';
const A_BASE = 'https://inf-miniapp.ds.163.com';
const A_MONTH_ACT_ID = '64e2dac081637d0001233717';
const A_MONTH_AS_ID = '6916d6f37035e938dffdf762';       // 月度礼包(三选一)
const A_WEEK_ACT_ID = '66876e22b4123722d1eaf86f';      // 周礼包/日礼包/月礼包碎片 所属活动
const A_WEEK_LUCK_DRAW_ID = '6687701ab4123722d1eaf878'; // 周礼包抽奖模块
const A_VIDEO_ACT_ID = '655d6c634612100001d09c0b';
const A_VIDEO_SCROLL_AS_ID = '655d6d5f4612100001d09c10'; // 「每日滑动视频10个」任务

// --- B 套：第五人格社区小程序 ---
const B_APP_ID = 'wx6a38cbb9e1881e51';
const B_EPRO_BASE = 'https://h55.s3.game.163.com/w/epro';
const B_S3_BASE = 'https://s3.game.163.com/c74399cc7be3aab5';
const B_GET_CODE_APPID = 'm5oy6w5t6gy0opuex7'; // open/auth/get_code 的 appid

// --- YYB-Go 协议服务（A 套自愈取码用）---
// 取码接口：POST /wxapp/getCode，body: {ref, app_id}，响应 {code:0, data:{result: code}}
// 兼容两种配置方式：
//   1. YYB_SERVER = "http://ip:8000@账号ref"（YYB-Go 面板同步的标准格式，@前是地址，@后是 ref）
//   2. DS_YYB_SERVER = "http://ip:8000" + DS_YYB_REF = "ref"（分开配）
// 给地址补 http:// 前缀（面板同步的 YYB_SERVER 通常是 "yyb-go:8000" 这种不带 scheme 的）
function normalizeServer(s) {
  s = String(s || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  return 'http://' + s;
}

function parseYybServer() {
  // 优先读标准 YYB_SERVER（面板同步的）
  const std = (process.env.YYB_SERVER || '').trim();
  if (std) {
    const at = std.lastIndexOf('@');
    if (at > 0) {
      return { server: normalizeServer(std.slice(0, at).trim()), ref: std.slice(at + 1).trim() };
    }
    // 没有 @ 后缀，就当作纯地址，ref 留空（YYB-Go 会取第一个在线账号）
    return { server: normalizeServer(std), ref: '' };
  }
  // 兼容自定义变量
  const server = normalizeServer(process.env.DS_YYB_SERVER);
  const ref = (process.env.DS_YYB_REF || '').trim();
  if (server) return { server, ref };
  return { server: '', ref: '' };
}
const YYB = parseYybServer();
const YYB_SERVER = YYB.server;
const YYB_REF = YYB.ref;

const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.80(0x1800504b) NetType/WIFI Language/zh_CN';
const REFERER_A = 'https://servicewechat.com/wx53eacbe0d8a7a95a/398/page-frame.html';
const REFERER_B = 'https://servicewechat.com/wx6a38cbb9e1881e51/933/page-frame.html';

// 缓存文件（存 deviceId / uid / roleId / server，跨次运行复用，避免每次随机变化）
const CACHE_FILE = path.join(process.cwd(), 'ds_welfare_cache.json');

// ============================================================
// 开关配置
// ============================================================
const CONFIG = {
  ENABLE_MONTH: true,        // A: 月度礼包（三选一）
  ENABLE_MONTH_FRAG: true,   // A: 月礼包领碎片（task 链）
  ENABLE_WEEK_DRAW: true,    // A: 周礼包抽奖
  ENABLE_VIDEO: true,        // A: 看视频领碎片
  ENABLE_SIGNIN: true,       // B: 每日签到 + 一键领奖
  ENABLE_SHARE: true,        // B: 分享抽奖
  VIDEO_MAX_LOOP: 12,
  VIDEO_FEED_COUNT: 10,
  SHARE_LOOP_MAX: 3,
};

const isDebug = /^(true|1|yes|on)$/i.test(process.env.DS_DEBUG || '');
const doDrawEnabled = /^(true|1|yes|on)$/i.test(process.env.DS_DO_DRAW || '');
const monthPrizeIndex = parseInt(process.env.DS_MONTH_PRIZE_INDEX || '1', 10);
const shareLoopMax = parseInt(process.env.DS_SHARE_LOOP || '1', 10);
const envRoleId = String(process.env.DS_ROLE_ID || '').trim();
const envServer = String(process.env.DS_SERVER || '').trim();

// ============================================================
// 工具函数
// ============================================================
const messages = [];
const taskLogs = [];
const failedAccounts = [];

function log(msg) { console.log(String(msg)); }
function debug(msg) { if (isDebug) console.log('  [debug] ' + String(msg)); }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function loadCache() {
  try {
    return JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
  } catch (e) { return {}; }
}
function saveCache(obj) {
  try { fs.writeFileSync(CACHE_FILE, JSON.stringify(obj), 'utf8'); } catch (e) { /* 忽略 */ }
}
function genDeviceId() {
  // 格式对齐真机：UUID + "." + 秒级时间戳
  const u = crypto.randomUUID();
  return `${u}.${Math.floor(Date.now() / 1000)}`;
}

function request({ method = 'GET', url, headers = {}, body, timeout = 15000 }) {
  return new Promise((resolve, reject) => {
    let urlObj;
    try {
      urlObj = new URL(url);
    } catch (e) {
      reject(new Error('非法地址: ' + url));
      return;
    }
    const client = urlObj.protocol === 'http:' ? http : https;
    let bodyData = body;
    if (bodyData && typeof bodyData === 'object') {
      bodyData = JSON.stringify(bodyData);
      if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
    }
    if (bodyData) headers['Content-Length'] = Buffer.byteLength(bodyData);
    const req = client.request({
      method,
      hostname: urlObj.hostname,
      port: urlObj.port || (urlObj.protocol === 'http:' ? 80 : 443),
      path: urlObj.pathname + urlObj.search,
      headers,
      timeout,
    }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const bodyStr = Buffer.concat(chunks).toString('utf-8');
        resolve({ status: res.statusCode, headers: res.headers, body: bodyStr });
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('请求超时')); });
    if (bodyData) req.write(bodyData);
    req.end();
  });
}

function loadNotifier() {
  for (const candidate of ['./sendNotify', './utils/sendNotify']) {
    try {
      const mod = require(candidate);
      if (mod && typeof mod.sendNotify === 'function') return mod;
    } catch (e) { /* 继续找 */ }
  }
  return null;
}

async function notify(title, subtitle, body) {
  if (!body) return;
  const full = subtitle ? `${subtitle}\n${body}` : body;
  log(`\n📣【${title}】\n${full}`);
  const notifier = loadNotifier();
  if (!notifier) {
    log('(未安装 sendNotify，本次仅输出日志；在青龙「通知设置」配好推送即可收到)');
    return;
  }
  try { await notifier.sendNotify(title, full); }
  catch (e) { log(`(推送失败: ${String(e && e.message || e).split('\n')[0]})`); }
}

function parseTokenList(raw) {
  const out = [];
  const s = String(raw || '').trim();
  if (!s) return out;
  if (s.startsWith('[')) {
    try {
      const arr = JSON.parse(s);
      for (const a of arr) {
        if (typeof a === 'string') out.push({ token: a.trim(), name: '' });
        else if (a && a.token) out.push({ token: String(a.token).trim(), name: a.name || '' });
      }
      return out;
    } catch (e) { /* 继续按纯文本解析 */ }
  }
  for (const seg of s.split(/[&\n]/)) {
    const t = seg.trim();
    if (!t) continue;
    const [token, ...rest] = t.split('#');
    out.push({ token: token.trim(), name: rest.join('#').trim() });
  }
  return out;
}

// ============================================================
// A 套：网易大神（GL-Token）
// ============================================================
class AccountRunnerA {
  constructor(acc) {
    this.token = acc.token;       // 可能是 GL-Token（32hex）或 URS token（长字符串）
    this.name = acc.name;
    this.uid = '';
    this.deviceId = '';
    this.roleId = envRoleId;
    this.server = envServer;
    this.roleNick = '';
    this.logs = [];
    this.notifyLines = [];
    this.cache = loadCache();
  }
  line(msg, { notify = false } = {}) {
    this.logs.push(msg);
    if (notify) this.notifyLines.push(msg);
  }

  // 判断 token 是 GL-Token（32位hex）还是 URS token
  isGlToken(t) {
    return /^[0-9a-fA-F]{32}$/.test(t || '');
  }

  // A 套请求：带全量 GL 头（实测签名 GL-CheckSum/GL-Nonce 服务端不校验）
  glHeaders(extra = {}) {
    return {
      'User-Agent': UA,
      'Referer': REFERER_A,
      'Content-Type': 'application/json',
      'GL-Uid': this.uid,
      'GL-DeviceId': this.deviceId,
      'GL-Channel': 'god_' + A_APP_ID,
      'GL-ClientType': '52',
      'GL-Source': 'THIRD_WX',
      ...(this.token && this.isGlToken(this.token) ? { 'GL-Token': this.token } : {}),
      ...extra,
    };
  }
  async getA(path) {
    const res = await request({ method: 'GET', url: A_BASE + path, headers: this.glHeaders() });
    let json = null; try { json = JSON.parse(res.body); } catch (e) {}
    return { status: res.status, json, raw: res.body };
  }
  async postA(path, data) {
    const res = await request({ method: 'POST', url: A_BASE + path, headers: this.glHeaders(), body: data });
    let json = null; try { json = JSON.parse(res.body); } catch (e) {}
    return { status: res.status, json, raw: res.body };
  }

  // 从 YYB-Go 取微信 wx.login code
  async fetchWxCode() {
    if (!YYB_SERVER) throw new Error('未配置 DS_YYB_SERVER，无法自愈（需 YYB-Go 协议服务取微信 code）');
    const body = { app_id: A_APP_ID };
    if (YYB_REF) body.ref = YYB_REF;
    const res = await request({
      method: 'POST',
      url: YYB_SERVER + '/wxapp/getCode',
      headers: { 'Content-Type': 'application/json' },
      body,
      timeout: 20000,
    });
    debug('YYB getCode => ' + res.body.slice(0, 300));
    let json = null; try { json = JSON.parse(res.body); } catch (e) {}
    if (!json || json.code !== 0 || !json.data || !json.data.result) {
      throw new Error('YYB-Go 取码失败: ' + (json && json.msg || res.body.slice(0, 100)));
    }
    return json.data.result;
  }

  // 用 URS token + wxLoginCode 换 GL-Token（自愈核心）
  async wxLogin(ursToken, wxCode, oldGlToken) {
    const body = {
      appId: A_APP_ID,
      ursAuthInfo: { ursType: 1, token: ursToken, wxLoginCode: wxCode },
      phoneUnbindCheck: true,
      deviceInfo: {
        system: 'iOS 27.0.1', benchmarkLevel: -1, isFoldable: false,
        model: 'iPhone 16e<iPhone17,5>', isTablet: false, memorySize: 7720,
        brand: 'iPhone', platform: 'ios',
      },
    };
    // 真实抓包：base/wx/login 请求带 GL-Uid 和（旧的）GL-Token 头。
    // 换票接口用旧 GL-Token 定位用户，即使旧 token 已"失效"（getUserInfo 失败）也能换新。
    const headers = {
      'User-Agent': UA,
      'Referer': REFERER_A,
      'Content-Type': 'application/json',
      'GL-Channel': 'god_' + A_APP_ID,
      'GL-DeviceId': this.deviceId,
      'GL-ClientType': '52',
      'GL-Source': 'THIRD_WX',
      ...(this.uid ? { 'GL-Uid': this.uid } : {}),
      ...(oldGlToken ? { 'GL-Token': oldGlToken } : {}),
    };
    const res = await request({ method: 'POST', url: A_BASE + '/v1/miniapp/base/wx/login', headers, body });
    debug('wx/login => ' + res.body.slice(0, 400));
    let json = null; try { json = JSON.parse(res.body); } catch (e) {}
    if (!json || json.code !== 200 || !json.result || !json.result.token) {
      throw new Error('wx/login 失败: ' + (json && json.errmsg || res.body.slice(0, 100)));
    }
    return json.result;
  }

  // 探测登录态：失败则尝试自愈
  async initIdentity() {
    this.deviceId = this.cache.deviceId || genDeviceId();

    // 如果配置的是 URS token（非32hex），走登录换 GL-Token
    // 但换票需要"旧 GL-Token"头，用缓存里的 glToken（如果有）
    if (!this.isGlToken(this.token)) {
      this.line('• 检测到 URS token，正在换 GL-Token...');
      const oldGl = this.cache.glToken || '';
      const wxCode = await this.fetchWxCode();
      const r = await this.wxLogin(this.token, wxCode, oldGl);
      this.token = r.token;                        // 新 GL-Token
      this.uid = (r.user && r.user.uid) || '';
      this.cache.uid = this.uid;
      this.cache.deviceId = this.deviceId;
      this.cache.glToken = r.token;                // 缓存新 GL-Token
      this.cache.ursToken = (r.ursAuthInfo && r.ursAuthInfo.token) || ''; // 新 URS token
      saveCache(this.cache);
      this.line(`• 登录成功: uid=${this.uid}，GL-Token 已更新`);
      return;
    }

    // 是 GL-Token，先试 getUserInfo 探测
    const u = await this.getA('/v1/miniapp/base/user/getUserInfo');
    debug('getUserInfo => ' + JSON.stringify(u.json));
    if (u.json && u.json.code === 200 && u.json.result && u.json.result.uid) {
      this.uid = String(u.json.result.uid || '');
      this.cache.deviceId = this.deviceId;
      this.cache.uid = this.uid;
      this.cache.glToken = this.token;
      saveCache(this.cache);
      this.line(`• 用户: ${u.json.result.nick || this.uid}（uid=${this.uid}）`);
      return;
    }

    // GL-Token 失效，尝试用缓存的 URS token 自愈
    const cachedUrs = this.cache.ursToken;
    if (cachedUrs && YYB_SERVER) {
      this.line('• GL-Token 失效，尝试 URS token 自愈...');
      try {
        const wxCode = await this.fetchWxCode();
        const r = await this.wxLogin(cachedUrs, wxCode, this.token);
        this.token = r.token;
        this.uid = (r.user && r.user.uid) || '';
        this.cache.uid = this.uid;
        this.cache.glToken = r.token;
        this.cache.ursToken = (r.ursAuthInfo && r.ursAuthInfo.token) || '';
        saveCache(this.cache);
        this.line(`• 自愈成功: uid=${this.uid}，GL-Token 已更新`, { notify: true });
        return;
      } catch (e) {
        this.line(`  ✗ 自愈失败: ${e.message}`);
      }
    }

    // 彻底失败
    const errmsg = (u.json && u.json.errmsg) || '无响应';
    throw new Error('GL-Token 失效且无法自愈（缺少 URS token 缓存或 DS_YYB_SERVER）。请重新抓 base/wx/login 的 ursAuthInfo.token 填入 DS_AUTH');
  }

  // 2. 拿角色（优先环境变量，其次缓存，再尝试接口）
  async getRole() {
    if (this.roleId && this.server) {
      this.line(`• 角色: ${this.roleNick || '配置'}（roleId=${this.roleId}, server=${this.server}）`);
      return;
    }
    if (this.cache.roleId && this.cache.server) {
      this.roleId = String(this.cache.roleId);
      this.server = String(this.cache.server);
      this.line(`• 角色: 缓存（roleId=${this.roleId}, server=${this.server}）`);
      return;
    }
    const { json } = await this.postA('/v1/miniapp/game/role/getOftenUseRole', { appKey: A_APP_KEY });
    debug('getOftenUseRole => ' + JSON.stringify(json));
    if (json && json.code === 200 && json.result) {
      const r = json.result;
      this.roleId = String(r.roleId || '');
      this.server = String(r.server || '');
      this.roleNick = r.nick || '';
      this.cache.roleId = this.roleId;
      this.cache.server = this.server;
      saveCache(this.cache);
      this.line(`• 角色: ${this.roleNick}（roleId=${this.roleId}, server=${this.server}）`);
    } else {
      // 868「请升级版本」等：不影响月/周礼包（不依赖 roleId），只影响看视频
      const code = json && json.code;
      this.line(`• 角色获取失败(code=${code || '?'})，看视频任务可能受影响；月/周礼包不受影响`);
    }
  }

  // 3. 月度礼包（三选一）
  async doMonth() {
    if (!CONFIG.ENABLE_MONTH) return;
    this.line('【月度礼包·三选一】');
    const info = await this.postA('/v1/miniapp/act/en-wechat/cycle-reward/info', { actId: A_MONTH_ACT_ID, asId: A_MONTH_AS_ID, asType: 30 });
    debug('cycle-reward/info => ' + JSON.stringify(info.json));
    if (!info.json || info.json.code !== 200 || !info.json.result) {
      this.line(`  ✗ 查询失败: ${info.json && info.json.errmsg || info.raw}`); return;
    }
    const r = info.json.result;
    if (r.rewardedInCurrentCycle) { this.line('  · 本月已领取，跳过'); return; }
    const prizes = r.prizes || [];
    if (!prizes.length) { this.line('  · 无可领取奖品'); return; }
    const idx = Math.max(0, Math.min(monthPrizeIndex, prizes.length - 1));
    const pick = prizes[idx];
    this.line(`  · 可领取 ${prizes.length} 项，选择第 ${idx + 1} 项：${pick.name}`);
    const grant = await this.postA('/v1/miniapp/act/en-wechat/cycle-reward/grant', { actId: A_MONTH_ACT_ID, asId: A_MONTH_AS_ID, asType: 30, prizeIdList: [pick.prizeId] });
    debug('cycle-reward/grant => ' + JSON.stringify(grant.json));
    if (grant.json && grant.json.code === 200) {
      const got = (grant.json.result && grant.json.result[0]) || {};
      this.line(`  ✓ 领取成功: ${got.prizeName || pick.name}`, { notify: true });
    } else {
      this.line(`  ✗ 领取失败: ${grant.json && grant.json.errmsg || grant.raw}`, { notify: true });
    }
  }

  // 4. 月礼包领碎片（task 链，actId=66876e22 下 7 个「月礼包」task，按等级自动匹配）
  async doMonthFrag() {
    if (!CONFIG.ENABLE_MONTH_FRAG) return;
    this.line('【月礼包·领碎片】');
    // 用 actInfo 拿到该活动下所有「月礼包」task 的 asId（标题含"月礼包"且 asType=4）
    const actInfo = await this.postA('/v1/miniapp/act/module/common/actInfo', { actId: A_WEEK_ACT_ID, ignoreFilterValidTime: true });
    debug('actInfo(66876e22) => ' + JSON.stringify(actInfo.json));
    if (!actInfo.json || actInfo.json.code !== 200 || !actInfo.json.result) {
      this.line(`  ✗ 查询活动失败: ${actInfo.json && actInfo.json.errmsg || actInfo.raw}`); return;
    }
    const modules = actInfo.json.result.moduleList || [];
    const fragAsIds = modules
      .filter(m => m.asType === 4 && /月礼包/.test(m.title || ''))
      .map(m => m.asId)
      .filter(Boolean);
    if (!fragAsIds.length) { this.line('  · 未找到月礼包碎片任务'); return; }

    // 查这些 task 的状态
    const tinfo = await this.postA('/v1/miniapp/act/task/taskInfo', {
      actId: A_WEEK_ACT_ID, asIdList: fragAsIds, asType: 4, appKey: A_APP_KEY,
      roleId: this.roleId || '', server: this.server || '',
    });
    debug('taskInfo(月礼包) => ' + JSON.stringify(tinfo.json));
    if (!tinfo.json || tinfo.json.code !== 200 || !tinfo.json.result) {
      this.line(`  ✗ 查询任务失败: ${tinfo.json && tinfo.json.errmsg || tinfo.raw}`); return;
    }
    const tasks = tinfo.json.result.taskList || [];
    let done = 0, skipped = 0;
    for (const t of tasks) {
      if (t.completed && t.alreadyGot) { skipped++; continue; }
      // 领取该碎片 task
      const r = await this.postA('/v1/miniapp/act/task/doActTask', {
        actId: A_WEEK_ACT_ID, asId: t.asId, asType: 4, appKey: A_APP_KEY,
        roleId: this.roleId || '', server: this.server || '',
      });
      debug(`doActTask(月礼包 ${t.title}) => ` + JSON.stringify(r.json));
      if (r.json && r.json.code === 200 && r.json.result) {
        const rr = r.json.result;
        const prize = (rr.prizeList && rr.prizeList[0] && rr.prizeList[0].name) || rr.completedText || '';
        if (rr.completed || rr.alreadyGot) {
          this.line(`  ✓ 领取成功: ${t.title}${prize ? '（' + prize + '）' : ''}`, { notify: true });
          done++;
        } else {
          this.line(`  · ${t.title}: ${rr.completedText || '未达成领取条件，跳过'}`);
          skipped++;
        }
      } else {
        this.line(`  ✗ 领取失败(${t.title}): ${r.json && r.json.errmsg || r.raw}`, { notify: true });
      }
      await sleep(500 + Math.floor(Math.random() * 500));
    }
    if (done === 0 && skipped === tasks.length) this.line('  · 本月碎片已全部领取');
    else this.line(`  · 本次领取 ${done} 项，跳过 ${skipped} 项`);
  }

  // 5. 周礼包抽奖
  async doWeekDraw() {
    if (!CONFIG.ENABLE_WEEK_DRAW) return;
    this.line('【周礼包抽奖】');
    const info = await this.postA('/v1/miniapp/act/module/luckDraw/getMultiLuckDrawInfo', { actId: A_WEEK_ACT_ID, asIdList: [A_WEEK_LUCK_DRAW_ID], asType: 2 });
    debug('luckDraw info => ' + JSON.stringify(info.json));
    if (!info.json || info.json.code !== 200 || !info.json.result) {
      this.line(`  ✗ 查询失败: ${info.json && info.json.errmsg || info.raw}`); return;
    }
    const list = info.json.result.luckDrawList || [];
    if (!list.length) { this.line('  · 无抽奖活动'); return; }
    const d = list[0];
    // 剩余次数：优先 myLeftDrawChance，兼容 currentPeriodLeftDrawChance
    const left = d.myLeftDrawChance ?? d.currentPeriodLeftDrawChance ?? 0;
    this.line(`  · 剩余抽奖次数: ${left}（本周已抽 ${d.myNumberOfDraws || 0} 次，周期=${d.drawChancePeriod}）`);
    if (!doDrawEnabled) {
      if (left > 0) this.line('  · 有剩余次数，但 DS_DO_DRAW 未开启，仅查询（要执行抽奖请设 DS_DO_DRAW=true）');
      return;
    }
    // 抽奖执行接口（已从 JS bundle 逆向确认：/v1/miniapp/act/module/luckDraw/draw）
    // 参数：{ actId, asId: luckDrawId, asType: 2 }（asId 就是 luckDrawId）
    const times = left || 0;
    for (let i = 0; i < times; i++) {
      const draw = await this.postA('/v1/miniapp/act/module/luckDraw/draw', { actId: A_WEEK_ACT_ID, asId: d.luckDrawId || A_WEEK_LUCK_DRAW_ID, asType: 2 });
      debug('luckDraw draw => ' + JSON.stringify(draw.json));
      if (draw.json && draw.json.code === 200) {
        const res = draw.json.result || {};
        const won = res.winPrize && res.winPrize.name ? res.winPrize.name : (res.isWin ? '中奖' : '未中奖');
        this.line(`  ✓ 抽奖结果: ${won}`, { notify: true });
      } else {
        this.line(`  ✗ 抽奖失败: ${draw.json && draw.json.errmsg || draw.raw}`, { notify: true });
        break;
      }
      await sleep(800);
    }
  }

  // 6. 看视频领碎片
  async fetchFeedIds() {
    const res = await this.postA('/v1/miniapp/recommend/feed/discovery-stream', { appId: A_APP_ID, squareId: A_SQUARE_ID, feedType: 3, personalized: true, count: CONFIG.VIDEO_FEED_COUNT });
    debug('discovery-stream => ' + JSON.stringify(res.json).slice(0, 500));
    if (!res.json || res.json.code !== 200 || !res.json.result) return [];
    const feeds = res.json.result.feeds || [];
    return feeds.map(f => f.id).filter(Boolean);
  }
  async doVideo() {
    if (!CONFIG.ENABLE_VIDEO) return;
    if (!this.roleId || !this.server) {
      this.line('【看视频领碎片】跳过：未获取到角色（roleId/server 缺失），可设 DS_ROLE_ID/DS_SERVER 指定');
      return;
    }
    this.line('【看视频领碎片】');
    const tinfo = await this.postA('/v1/miniapp/immerse-video/task/getBySquareId', { squareId: A_SQUARE_ID, visibleOSType: 'IOS', visiblePrdType: 'MINI_PROGRAM' });
    debug('getBySquareId => ' + JSON.stringify(tinfo.json));
    if (!tinfo.json || tinfo.json.code !== 200 || !tinfo.json.result) {
      this.line(`  ✗ 查询任务失败: ${tinfo.json && tinfo.json.errmsg || tinfo.raw}`); return;
    }
    const t = tinfo.json.result;
    this.line(`  · 任务: ${t.title || '看视频'}（actId=${t.actId}）`);
    const feedIds = await this.fetchFeedIds();
    if (!feedIds.length) { this.line('  · 未拉到视频流，跳过'); return; }
    this.line(`  · 拉到 ${feedIds.length} 个视频`);
    let submitted = 0;
    for (const feedId of feedIds) {
      if (submitted >= CONFIG.VIDEO_MAX_LOOP) break;
      const r = await this.postA('/v1/miniapp/act/task/doActTask', { actId: A_VIDEO_ACT_ID, asId: A_VIDEO_SCROLL_AS_ID, asType: 4, appKey: A_APP_KEY, roleId: this.roleId, server: this.server, feedId, squareId: A_SQUARE_ID, feedType: 3 });
      debug(`doActTask(${feedId}) => ` + JSON.stringify(r.json));
      if (r.json && r.json.code === 200 && r.json.result) {
        const rr = r.json.result;
        submitted++;
        if (rr.completed) { this.line(`  ✓ 看视频任务完成（${rr.completedText || ''}）`, { notify: true }); break; }
      } else {
        this.line(`  ✗ 看视频提交失败: ${r.json && r.json.errmsg || r.raw}`, { notify: true }); break;
      }
      await sleep(500 + Math.floor(Math.random() * 500));
    }
    if (submitted > 0) this.line(`  ✓ 本次提交 ${submitted} 个视频`);
  }

  async run() {
    try {
      await this.initIdentity();
      await this.getRole();
      await this.doMonth();
      await this.doMonthFrag();
      await this.doWeekDraw();
      await this.doVideo();
    } catch (e) {
      this.line(`✗ 执行异常: ${e.message}`, { notify: true });
    }
  }
}

// ============================================================
// B 套：第五人格社区小程序（wxToken → access_token 自愈）
// ============================================================
class AccountRunnerB {
  constructor(acc) {
    this.wxToken = acc.token;
    this.name = acc.name;
    this.accessToken = ''; // 运行时自愈
    this.logs = [];
    this.notifyLines = [];
  }
  line(msg, { notify = false } = {}) {
    this.logs.push(msg);
    if (notify) this.notifyLines.push(msg);
  }
  async getEpro(path) {
    const headers = { 'User-Agent': UA, 'Referer': REFERER_B, 'content-type': 'application/json', 'wxToken': this.wxToken };
    const res = await request({ method: 'GET', url: B_EPRO_BASE + path, headers });
    let json = null; try { json = JSON.parse(res.body); } catch (e) {}
    return { status: res.status, json, raw: res.body };
  }
  async getS3(path) {
    const headers = { 'User-Agent': UA, 'Referer': REFERER_B, 'content-type': 'application/json', 'access_token': this.accessToken };
    const res = await request({ method: 'GET', url: B_S3_BASE + path, headers });
    let json = null; try { json = JSON.parse(res.body); } catch (e) {}
    return { status: res.status, json, raw: res.body };
  }
  async postS3(path, data) {
    const headers = { 'User-Agent': UA, 'Referer': REFERER_B, 'content-type': 'application/json' };
    if (this.accessToken) headers['access_token'] = this.accessToken;
    const res = await request({ method: 'POST', url: B_S3_BASE + path, headers, body: data });
    let json = null; try { json = JSON.parse(res.body); } catch (e) {}
    return { status: res.status, json, raw: res.body };
  }

  // 用 wxToken 自愈 access_token：get_code -> wxMiniLogin
  async refreshAccessToken() {
    const codeRes = await this.getEpro(`/open/auth/get_code?appid=${B_GET_CODE_APPID}`);
    debug('get_code => ' + JSON.stringify(codeRes.json));
    if (!codeRes.json || codeRes.json.code !== 200 || !codeRes.json.data) {
      throw new Error('获取 code 失败（wxToken 可能失效）: ' + (codeRes.json && codeRes.json.msg || codeRes.raw));
    }
    const code = codeRes.json.data;
    const loginRes = await this.postS3('/user/wxMiniLogin', { code });
    debug('wxMiniLogin => ' + JSON.stringify(loginRes.json));
    if (!loginRes.json || loginRes.json.code !== 200 || !loginRes.json.data || !loginRes.json.data.token) {
      throw new Error('wxMiniLogin 失败: ' + (loginRes.json && loginRes.json.msg || loginRes.raw));
    }
    this.accessToken = loginRes.json.data.token;
    return true;
  }

  async doSignIn() {
    if (!CONFIG.ENABLE_SIGNIN) return;
    this.line('【每日签到 + 一键领奖】');
    const prize = await this.getEpro('/signIn/getPrizeList');
    debug('getPrizeList => ' + JSON.stringify(prize.json));
    if (!prize.json || prize.json.code !== 200) {
      this.line(`  ✗ 查询失败: ${prize.json && prize.json.msg || prize.raw}`); return;
    }
    const d = prize.json.data || {};
    this.line(`  · 累计签到 ${d.totalSignIn} 天，本月 ${d.monthSignIn} 天，本周 ${d.weekSignIn} 天，今日 ${d.daySignIn ? '已签' : '未签'}`);

    if (!d.daySignIn) {
      const si = await this.getEpro('/signIn/signIn');
      debug('signIn => ' + JSON.stringify(si.json));
      if (si.json && si.json.code === 200) this.line('  ✓ 签到成功', { notify: true });
      else this.line(`  ✗ 签到失败: ${si.json && si.json.msg || si.raw}`, { notify: true });
    }

    const prizeIds = d.prizeIds || [];
    if (prizeIds.length) {
      const ids = prizeIds.join(',');
      const ap = await this.getEpro(`/signIn/autoPrize?prizeIds=${encodeURIComponent(ids)}`);
      debug('autoPrize => ' + JSON.stringify(ap.json));
      if (ap.json && ap.json.code === 200) {
        const got = (ap.json.data && ap.json.data.prizeIds) || [];
        this.line(`  ✓ 一键领取成功（${got.length} 项）`, { notify: true });
      } else {
        this.line(`  ✗ 领奖失败: ${ap.json && ap.json.msg || ap.raw}`, { notify: true });
      }
    } else {
      this.line('  · 无待领奖励');
    }
  }

  async doShare() {
    if (!CONFIG.ENABLE_SHARE) return;
    this.line('【分享抽奖】');
    const maxLoop = Math.max(1, Math.min(shareLoopMax, CONFIG.SHARE_LOOP_MAX));
    let drew = 0;
    for (let i = 0; i < maxLoop; i++) {
      const share = await this.getS3('/user/share');
      debug('user/share => ' + JSON.stringify(share.json));
      if (share.json && share.json.code === 200) {
        this.line(`  · 分享成功（第 ${i + 1} 次）`);
      } else {
        this.line(`  ✗ 分享失败: ${share.json && share.json.msg || share.raw}`, { notify: true });
        break;
      }
      await sleep(600);
      const play = await this.getS3('/user/play');
      debug('user/play => ' + JSON.stringify(play.json));
      if (play.json && play.json.code === 200 && play.json.data) {
        const p = play.json.data;
        drew++;
        this.line(`  ✓ 抽奖结果: ${p.itemName || '未知'}`, { notify: true });
      } else {
        this.line(`  ✗ 抽奖失败: ${play.json && play.json.msg || play.raw}`, { notify: true });
        break;
      }
      await sleep(600);
    }
    if (drew > 0) this.line(`  ✓ 本次共抽奖 ${drew} 次`);
  }

  async run() {
    try {
      await this.refreshAccessToken();
      this.line('• 登录态自愈成功');
      await this.doSignIn();
      await this.doShare();
    } catch (e) {
      this.line(`✗ 执行异常: ${e.message}`, { notify: true });
    }
  }
}

// ============================================================
// 主流程
// ============================================================
async function main() {
  const accountsA = parseTokenList(process.env.DS_AUTH);
  const accountsB = parseTokenList(process.env.DS_WX_TOKEN);

  if (!accountsA.length && !accountsB.length) {
    log('❌ 未配置任何 token。请至少填 DS_AUTH（GL-Token）或 DS_WX_TOKEN（wxToken）。');
    return;
  }

  // 通知汇总：每个账号一块，每块是「• 任务名: 奖励」列表
  const summaryReport = [];

  if (accountsA.length) {
    log(`【A 套 · 网易大神】共 ${accountsA.length} 个账号`);
    for (let i = 0; i < accountsA.length; i++) {
      const acc = accountsA[i];
      log(`\n======== ▷ A${i + 1} ${acc.name ? '(' + acc.name + ')' : ''} ◁ ========`);
      const runner = new AccountRunnerA(acc);
      await runner.run();
      // 通知正文：收集有 notify 标记的奖励行，转成 bullet（去掉行首缩进与多余空格）
      const bullets = runner.notifyLines.map(l => l.replace(/^\s*/, '').replace(/^(✓|✗)/, '$1 '));
      if (bullets.length) {
        const tag = accountsA.length > 1 ? `【A${i + 1}${acc.name ? ' · ' + acc.name : ''}】` : '';
        summaryReport.push((tag ? tag + '\n' : '') + bullets.join('\n'));
      }
      if (i < accountsA.length - 1) await sleep(1000 + Math.floor(Math.random() * 2000));
    }
  }

  if (accountsB.length) {
    log(`\n【B 套 · 第五人格社区】共 ${accountsB.length} 个账号`);
    for (let i = 0; i < accountsB.length; i++) {
      const acc = accountsB[i];
      log(`\n======== ▷ B${i + 1} ${acc.name ? '(' + acc.name + ')' : ''} ◁ ========`);
      const runner = new AccountRunnerB(acc);
      await runner.run();
      const bullets = runner.notifyLines.map(l => l.replace(/^\s*/, '').replace(/^(✓|✗)/, '$1 '));
      if (bullets.length) {
        const tag = accountsB.length > 1 ? `【B${i + 1}${acc.name ? ' · ' + acc.name : ''}】` : '';
        summaryReport.push((tag ? tag + '\n' : '') + bullets.join('\n'));
      }
      if (i < accountsB.length - 1) await sleep(1000 + Math.floor(Math.random() * 2000));
    }
  }

  if (failedAccounts.length) summaryReport.push(`❌ 失效账号: ${failedAccounts.join('、')}`);
  if (taskLogs.length) log('\n\n======== 汇总 ========\n' + taskLogs.join('\n\n'));

  if (!summaryReport.length) return;

  const totalAccounts = accountsA.length + accountsB.length;
  const subtitle = `执行完成 (${totalAccounts}个账号)`;
  const notifyBody = summaryReport.join('\n\n');
  await notify('第五人格福利', subtitle, notifyBody);
}

main().catch(e => {
  console.error(e.stack || e.message);
  process.exitCode = 1;
});
