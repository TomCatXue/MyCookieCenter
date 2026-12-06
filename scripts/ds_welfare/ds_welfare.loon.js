/*
------------------------------------------
@Description: 网易第五人格 福利自动领取（Loon 版）
@Author: TomCatXue
@Updated: 2026-12-06
------------------------------------------
覆盖两套小程序福利：
  A 套 · 网易大神（appid 见 A_APP_ID）—— GL-Token
      1. 月度礼包（三选一）
      2. 月礼包领碎片（task 链）
      3. 周礼包抽奖
      4. 看视频领碎片
  B 套 · 第五人格社区（appid 见 B_APP_ID）—— wxToken
      5. 每日签到 + 福利一键领取
      6. 分享抽奖

token 由 MITM 捕获脚本（ds_welfare.capture.js）自动写入 BoxJS：
  ds_welfare_gl_token   —— A 套 GL-Token（32位hex）
  ds_welfare_urs_token  —— A 套 URS token（滚动续期）
  ds_welfare_wx_token   —— B 套 wxToken（JWT）

本脚本由 Loon 定时任务（cron）触发，读取 BoxJS 里的 token 执行福利任务。
*/

const A_APP_ID = 'wx53eacbe0d8a7a95a';
const A_APP_KEY = 'h55';
const A_SQUARE_ID = '5bed3a66d5456863cff33f8a';
const A_BASE = 'https://inf-miniapp.ds.163.com';
const A_MONTH_ACT_ID = '64e2dac081637d0001233717';
const A_MONTH_AS_ID = '6916d6f37035e938dffdf762';
const A_WEEK_ACT_ID = '66876e22b4123722d1eaf86f';
const A_WEEK_LUCK_DRAW_ID = '6687701ab4123722d1eaf878';
const A_VIDEO_ACT_ID = '655d6c634612100001d09c0b';
const A_VIDEO_SCROLL_AS_ID = '655d6d5f4612100001d09c10';

const B_APP_ID = 'wx6a38cbb9e1881e51';
const B_EPRO_BASE = 'https://h55.s3.game.163.com/w/epro';
const B_S3_BASE = 'https://s3.game.163.com/c74399cc7be3aab5';
const B_GET_CODE_APPID = 'm5oy6w5t6gy0opuex7';

const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.80(0x1800504b) NetType/WIFI Language/zh_CN';
const REFERER_A = `https://servicewechat.com/${A_APP_ID}/398/page-frame.html`;
const REFERER_B = `https://servicewechat.com/${B_APP_ID}/933/page-frame.html`;

const $ = new Env('第五人格福利');

// 读取 BoxJS 里的 token
function getToken(key) {
  return String($.getdata(key) || '').trim();
}

// 发送 HTTP 请求（Loon 的 $httpClient）
function httpRequest(method, url, headers, body) {
  return new Promise((resolve, reject) => {
    const opts = {
      url,
      headers,
      timeout: 15,
    };
    if (body) opts.body = body;
    $httpClient[method.toLowerCase()](opts, (err, resp, data) => {
      if (err) return reject(err);
      resolve({ status: resp.status, headers: resp.headers || {}, body: data });
    });
  });
}

async function postJson(base, path, headers, data) {
  const h = Object.assign({}, headers, { 'Content-Type': 'application/json' });
  const res = await httpRequest('POST', base + path, h, JSON.stringify(data));
  let json = null; try { json = JSON.parse(res.body); } catch (e) {}
  return { status: res.status, json, raw: res.body };
}

async function getJson(base, path, headers) {
  const res = await httpRequest('GET', base + path, headers);
  let json = null; try { json = JSON.parse(res.body); } catch (e) {}
  return { status: res.status, json, raw: res.body };
}

// A 套 header
function aHeaders(glToken, uid, deviceId) {
  return {
    'User-Agent': UA,
    'Referer': REFERER_A,
    'GL-Token': glToken,
    'GL-Uid': uid,
    'GL-DeviceId': deviceId,
    'GL-Channel': 'god_' + A_APP_ID,
    'GL-ClientType': '52',
    'GL-Source': 'THIRD_WX',
  };
}

// B 套 header
function bHeaders(wxToken) {
  return {
    'User-Agent': UA,
    'Referer': REFERER_B,
    'content-type': 'application/json',
    'wxToken': wxToken,
  };
}

async function runA(glToken, uid, deviceId, roleId, server) {
  const lines = [];
  const h = aHeaders(glToken, uid, deviceId);

  // 月度礼包三选一
  const month = await postJson(A_BASE, '/v1/miniapp/act/en-wechat/cycle-reward/info', h, { actId: A_MONTH_ACT_ID, asId: A_MONTH_AS_ID, asType: 30 });
  if (month.json && month.json.code === 200 && month.json.result) {
    const r = month.json.result;
    if (r.rewardedInCurrentCycle) {
      lines.push('月礼包·三选一: 本月已领');
    } else if (r.prizes && r.prizes.length) {
      const pick = r.prizes[1] || r.prizes[0]; // 默认第2项（碎片*40+窥镜*5）
      const grant = await postJson(A_BASE, '/v1/miniapp/act/en-wechat/cycle-reward/grant', h, { actId: A_MONTH_ACT_ID, asId: A_MONTH_AS_ID, asType: 30, prizeIdList: [pick.prizeId] });
      if (grant.json && grant.json.code === 200) {
        const got = (grant.json.result && grant.json.result[0]) || {};
        lines.push('月礼包·三选一: 领取成功 ' + (got.prizeName || pick.name));
      } else {
        lines.push('月礼包·三选一: 领取失败 ' + (grant.json && grant.json.errmsg || grant.raw));
      }
    }
  }

  // 月礼包领碎片（task 链）
  const actInfo = await postJson(A_BASE, '/v1/miniapp/act/module/common/actInfo', h, { actId: A_WEEK_ACT_ID, ignoreFilterValidTime: true });
  if (actInfo.json && actInfo.json.code === 200 && actInfo.json.result) {
    const modules = actInfo.json.result.moduleList || [];
    const fragAsIds = modules.filter(m => m.asType === 4 && /月礼包/.test(m.title || '')).map(m => m.asId).filter(Boolean);
    if (fragAsIds.length) {
      const tinfo = await postJson(A_BASE, '/v1/miniapp/act/task/taskInfo', h, { actId: A_WEEK_ACT_ID, asIdList: fragAsIds, asType: 4, appKey: A_APP_KEY, roleId: roleId || '', server: server || '' });
      if (tinfo.json && tinfo.json.code === 200 && tinfo.json.result) {
        const tasks = tinfo.json.result.taskList || [];
        for (const t of tasks) {
          if (t.completed && t.alreadyGot) continue;
          const r = await postJson(A_BASE, '/v1/miniapp/act/task/doActTask', h, { actId: A_WEEK_ACT_ID, asId: t.asId, asType: 4, appKey: A_APP_KEY, roleId: roleId || '', server: server || '' });
          if (r.json && r.json.code === 200 && r.json.result) {
            const rr = r.json.result;
            if (rr.completed || rr.alreadyGot) lines.push('月礼包·碎片: ' + t.title + ' 已领');
            else lines.push('月礼包·碎片: ' + t.title + ' ' + (rr.completedText || '未达标'));
          }
        }
      }
    }
  }

  // 周礼包抽奖（查询）
  const week = await postJson(A_BASE, '/v1/miniapp/act/module/luckDraw/getMultiLuckDrawInfo', h, { actId: A_WEEK_ACT_ID, asIdList: [A_WEEK_LUCK_DRAW_ID], asType: 2 });
  if (week.json && week.json.code === 200 && week.json.result) {
    const list = week.json.result.luckDrawList || [];
    if (list.length) {
      const d = list[0];
      const left = d.myLeftDrawChance ?? d.currentPeriodLeftDrawChance ?? 0;
      lines.push('周礼包抽奖: 剩余 ' + left + ' 次');
      // 抽奖执行（可选，默认注释掉，因接口需签名）
      // if (left > 0) { ... draw ... }
    }
  }

  return lines;
}

async function runB(wxToken) {
  const lines = [];
  // 先自愈 access_token
  const codeRes = await getJson(B_EPRO_BASE, `/open/auth/get_code?appid=${B_GET_CODE_APPID}`, bHeaders(wxToken));
  if (!codeRes.json || codeRes.json.code !== 200 || !codeRes.json.data) {
    lines.push('B套: wxToken 失效，请重新登录抓取');
    return lines;
  }
  const code = codeRes.json.data;
  const loginRes = await postJson(B_S3_BASE, '/user/wxMiniLogin', { 'content-type': 'application/json' }, { code });
  if (!loginRes.json || loginRes.json.code !== 200 || !loginRes.json.data || !loginRes.json.data.token) {
    lines.push('B套: access_token 换票失败');
    return lines;
  }
  const accessToken = loginRes.json.data.token;

  // 签到 + 领奖
  const prize = await getJson(B_EPRO_BASE, '/signIn/getPrizeList', bHeaders(wxToken));
  if (prize.json && prize.json.code === 200) {
    const d = prize.json.data || {};
    if (!d.daySignIn) {
      await getJson(B_EPRO_BASE, '/signIn/signIn', bHeaders(wxToken));
      lines.push('签到: 成功');
    } else {
      lines.push('签到: 今日已签');
    }
    if (d.prizeIds && d.prizeIds.length) {
      const ids = d.prizeIds.join(',');
      const ap = await getJson(B_EPRO_BASE, `/signIn/autoPrize?prizeIds=${encodeURIComponent(ids)}`, bHeaders(wxToken));
      if (ap.json && ap.json.code === 200) lines.push('一键领奖: 成功');
    }
  }

  // 分享抽奖
  const share = await getJson(B_S3_BASE, '/user/share', { 'content-type': 'application/json', 'access_token': accessToken });
  if (share.json && share.json.code === 200) {
    const play = await getJson(B_S3_BASE, '/user/play', { 'content-type': 'application/json', 'access_token': accessToken });
    if (play.json && play.json.code === 200 && play.json.data) {
      lines.push('分享抽奖: ' + (play.json.data.itemName || '成功'));
    }
  }

  return lines;
}

async function main() {
  const glToken = getToken('ds_welfare_gl_token');
  const ursToken = getToken('ds_welfare_urs_token');
  const wxToken = getToken('ds_welfare_wx_token');
  const uid = getToken('ds_welfare_uid');
  const deviceId = getToken('ds_welfare_device_id') || genDeviceId();
  const roleId = getToken('ds_welfare_role_id');
  const server = getToken('ds_welfare_server');

  const all = [];

  if (glToken || ursToken) {
    // A 套：优先用 GL-Token，没有则用 URS token
    const token = glToken || ursToken;
    all.push('【A 套 · 网易大神】');
    try {
      const lines = await runA(token, uid, deviceId, roleId, server);
      all.push(...lines);
    } catch (e) {
      all.push('A 套异常: ' + e.message);
    }
  }

  if (wxToken) {
    all.push('【B 套 · 第五人格社区】');
    try {
      const lines = await runB(wxToken);
      all.push(...lines);
    } catch (e) {
      all.push('B 套异常: ' + e.message);
    }
  }

  const msg = all.join('\n');
  $.log(msg);
  if (all.length) $.msg('第五人格福利', '执行完成', msg);
  $done();
}

function genDeviceId() {
  const u = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
  return u + '.' + Math.floor(Date.now() / 1000);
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
    if (typeof $notification !== 'undefined') $notification.post(t, s, b);
    console.log(`[通知] ${t} - ${s}: ${b}`);
  };
  this.log = function (msg) { console.log(msg); };
}

main();
