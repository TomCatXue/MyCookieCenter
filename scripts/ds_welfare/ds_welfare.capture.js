/*
------------------------------------------
@Description: 网易第五人格 · token 捕获（MITM）
@Author: TomCatXue
@Updated: 2026-12-06
------------------------------------------
通过 MITM 抓取登录请求，自动更新 token 到 BoxJS：
  A 套 · 网易大神：抓 base/wx/login 请求头 + 响应，提取 GL-Token + URS token + uid
  B 套 · 第五人格社区：抓 wechatauth/callback 响应，提取 wxToken

抓取目标：
  1. request 阶段抓 A 套任意请求的 GL-Token / GL-Uid / GL-DeviceId 头
  2. response 阶段抓 base/wx/login 响应，提取新 GL-Token + 新 URS token
  3. response 阶段抓 wechatauth/callback 响应，提取 wxToken
*/

const $ = new Env('第五人格·token捕获');

function getHeader(headers, name) {
  const target = String(name).toLowerCase();
  for (const k in (headers || {})) {
    if (String(k).toLowerCase() === target) return headers[k];
  }
  return '';
}

function setIfChanged(key, value) {
  if (!value) return;
  const old = $.getdata(key);
  if (old !== value) {
    $.setdata(value, key);
    $.log(`[捕获] ${key} 已更新`);
  }
}

// A 套：抓请求头里的 GL-Token / GL-Uid / GL-DeviceId
function captureARequestHeaders() {
  const glToken = getHeader($request.headers, 'GL-Token');
  const uid = getHeader($request.headers, 'GL-Uid');
  const deviceId = getHeader($request.headers, 'GL-DeviceId');
  if (glToken) setIfChanged('ds_welfare_gl_token', glToken);
  if (uid) setIfChanged('ds_welfare_uid', uid);
  if (deviceId) setIfChanged('ds_welfare_device_id', deviceId);
}

// A 套：抓 base/wx/login 响应里的新 GL-Token + 新 URS token
function captureALoginResponse() {
  let body = $response.body;
  if (typeof body !== 'string') {
    try { body = String.fromCharCode.apply(null, new Uint8Array(body)); } catch (e) {}
  }
  try {
    const j = JSON.parse(body);
    if (j.code === 200 && j.result) {
      const r = j.result;
      if (r.token) setIfChanged('ds_welfare_gl_token', r.token);
      if (r.ursAuthInfo && r.ursAuthInfo.token) setIfChanged('ds_welfare_urs_token', r.ursAuthInfo.token);
      if (r.user && r.user.uid) setIfChanged('ds_welfare_uid', r.user.uid);
      // 也抓请求体里的 URS token（用于下次续期）
      if ($request && $request.body) {
        try {
          const reqBody = JSON.parse($request.body);
          if (reqBody.ursAuthInfo && reqBody.ursAuthInfo.token) setIfChanged('ds_welfare_urs_token', reqBody.ursAuthInfo.token);
        } catch (e) {}
      }
    }
  } catch (e) {}
}

// A 套：抓 getOftenUseRole 响应里的 roleId / server（看视频、碎片任务需要）
function captureARoleResponse() {
  let body = $response.body;
  if (typeof body !== 'string') {
    try { body = String.fromCharCode.apply(null, new Uint8Array(body)); } catch (e) {}
  }
  try {
    const j = JSON.parse(body);
    if (j.code === 200 && j.result) {
      const r = j.result;
      if (r.roleId) setIfChanged('ds_welfare_role_id', String(r.roleId));
      if (r.server) setIfChanged('ds_welfare_server', String(r.server));
    }
  } catch (e) {}
}

// B 套：抓 wechatauth/callback 响应里的 wxToken
function captureBLoginResponse() {
  let body = $response.body;
  if (typeof body !== 'string') {
    try { body = String.fromCharCode.apply(null, new Uint8Array(body)); } catch (e) {}
  }
  try {
    const j = JSON.parse(body);
    if (j.code === 200 && j.data) {
      const token = typeof j.data === 'string' ? j.data : (j.data.token || j.data.wxToken || '');
      if (token) setIfChanged('ds_welfare_wx_token', token);
    }
  } catch (e) {}
}

// 根据 URL 判断是 A 套还是 B 套
const url = $request && $request.url ? $request.url : '';

if (url.includes('inf-miniapp.ds.163.com')) {
  // A 套请求
  if (typeof $response !== 'undefined' && $response) {
    if (url.includes('base/wx/login')) {
      captureALoginResponse();
    } else if (url.includes('getOftenUseRole')) {
      captureARoleResponse();
    }
  } else {
    captureARequestHeaders();
  }
} else if (url.includes('h55.s3.game.163.com') || url.includes('wechatauth/callback')) {
  // B 套
  if (typeof $response !== 'undefined' && $response && url.includes('wechatauth/callback')) {
    captureBLoginResponse();
  }
}

$done();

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
  this.log = function (msg) { console.log(msg); };
}
