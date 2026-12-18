/*
------------------------------------------
@Description: 微信读书 · Cookie 与凭据捕获专用脚本
@Author: TomCatXue
@Updated: 2026-12-18
------------------------------------------
支持捕获目标：
1. 微信读书网页端 / 翻牌游戏 (weread.qq.com/flip-card-game) -> wr_vid, wr_skey
2. 微信读书 App 登录接口 (/login) -> refreshToken, deviceId, vid, skey, accessToken
3. 微信读书 App 免费图书馆 / 常规接口 -> vid, skey, basever, channelid, ua, deviceId

策略说明：
- 统一读写持久化键 weread_auth_v2（与 DaiDaiPanel.boxjs.json 及 ql_script/weread.js 完全对齐）
- 任一有效凭据变化即保存、通知并同步呆呆面板，不再静默吞掉部分凭据
- 等待异步同步回调（3.5s 熔断保护）后再调用 $done({})，避免回调被提前终止
*/

const SCRIPT_VERSION = "2026-12-18.r1";
const AUTH_KEY = "weread_auth_v2";
const NOTIFY_GAP_MS = 10 * 1000;
const $ = new Env("WeRead · Cookie捕获");

function getHeader(headers, name) {
    const target = String(name).toLowerCase();
    for (const k in (headers || {})) {
        if (String(k).toLowerCase() === target) return headers[k];
    }
    return "";
}

function getStoredAuth() {
    const raw = $.getdata(AUTH_KEY);
    if (!raw) return {};
    try { return JSON.parse(raw); } catch (e) { return {}; }
}

function safeDecode(str) {
    try { return decodeURIComponent(str); } catch (e) { return str; }
}

function getDaidaiConfig() {
    let hostRaw = $.getdata("daidai_panel_host");
    let appKey = String($.getdata("daidai_panel_app_key") || "").trim();
    let appSecret = String($.getdata("daidai_panel_app_secret") || "").trim();

    if (typeof $argument !== "undefined" && $argument) {
        const argStr = typeof $argument === "string" ? $argument : "";
        if (argStr) {
            const mHost = argStr.match(/(?:^|[&?])(?:host|daidai_url)=([^&]+)/i);
            const mKey = argStr.match(/(?:^|[&?])(?:key|daidai_key)=([^&]+)/i);
            const mSec = argStr.match(/(?:^|[&?])(?:secret|daidai_secret)=([^&]+)/i);
            if (mHost && safeDecode(mHost[1]).trim()) {
                hostRaw = safeDecode(mHost[1]).trim();
                $.setdata(hostRaw, "daidai_panel_host");
            }
            if (mKey && safeDecode(mKey[1]).trim()) {
                appKey = safeDecode(mKey[1]).trim();
                $.setdata(appKey, "daidai_panel_app_key");
            }
            if (mSec && safeDecode(mSec[1]).trim()) {
                appSecret = safeDecode(mSec[1]).trim();
                $.setdata(appSecret, "daidai_panel_app_secret");
            }
        }
    }
    let host = String(hostRaw || "").trim();
    host = host.replace(/\/+(api|envs)?\/?$/i, "").replace(/\/+$/, "");
    if (host && !/^https?:\/\//i.test(host)) host = "http://" + host;
    return { host, appKey, appSecret };
}

function syncToDaidai({ name, value, ident, group }, cb) {
    const cfg = getDaidaiConfig();
    const host = cfg.host;
    const appKey = cfg.appKey;
    const appSecret = cfg.appSecret;

    if (!host || !appKey || !appSecret) {
        if (cb) cb({ ok: false, reason: "呆呆面板未配置" });
        return;
    }
    const syncEnabled = String($.getdata("daidai_sync_enabled") || "true").toLowerCase();
    if (syncEnabled === "false") {
        if (cb) cb({ ok: false, reason: "自动同步已关闭" });
        return;
    }

    const panelGroup = String($.getdata("daidai_panel_group") || group || "MyCookieCenter").trim();
    const valStr = typeof value === "string" ? value : JSON.stringify(value);

    let called = false;
    const safeCb = (res) => {
        if (called) return;
        called = true;
        if (cb) cb(res);
    };

    const timer = setTimeout(() => {
        safeCb({ ok: false, reason: "同步请求超时(3.5s)" });
    }, 3500);

    const finishSync = (res) => {
        clearTimeout(timer);
        safeCb(res);
    };

    const doRequest = (method, path, headers, body, next) => {
        if (typeof $httpClient === "undefined" || !$httpClient) {
            return next(new Error("无 $httpClient 环境"));
        }
        const opts = {
            url: host + path,
            method: method,
            headers: Object.assign({ "Content-Type": "application/json", "Accept": "application/json" }, headers || {}),
            timeout: 3000
        };
        if (body) opts.body = typeof body === "string" ? body : JSON.stringify(body);
        $httpClient[method.toLowerCase()](opts, (err, resp, data) => {
            if (err) return next(err);
            let json = null;
            try { json = typeof data === "string" ? JSON.parse(data) : data; } catch (e) {}
            next(null, (resp && (resp.statusCode || resp.status)) || 0, json, data);
        });
    };

    const fetchToken = (tCb) => {
        try {
            const cache = JSON.parse($.getdata("daidai_panel_token_cache") || "{}");
            if (cache.host === host && cache.appKey === appKey && cache.token && Number(cache.expiresAt || 0) > Date.now() + 60000) {
                return tCb(null, cache.token);
            }
        } catch (e) {}

        doRequest("POST", "/api/open-api/token", {}, { app_key: appKey, app_secret: appSecret }, (err, status, json) => {
            if (err || !json) return tCb(err || new Error("获取 Token 无响应"));
            const d = json.data || json;
            if (!d.access_token) return tCb(new Error("未返回 access_token"));
            const exp = Date.now() + Number(d.expires_in || 86400) * 1000;
            $.setdata(JSON.stringify({ host, appKey, token: d.access_token, expiresAt: exp }), "daidai_panel_token_cache");
            tCb(null, d.access_token);
        });
    };

    const doSync = (tok, qJson) => {
        const authH = { Authorization: "Bearer " + tok };
        const proceed = (res) => {
            const rows = (res && Array.isArray(res.data) ? res.data : []).filter(it => it && it.name === name);
            let target = null;
            if (rows.length > 1) {
                if (ident && ident.val) {
                    const tVal = String(ident.val).trim();
                    for (const r of rows) {
                        const vStr = String(r.value || "");
                        const rStr = String(r.remarks || "");
                        if (vStr.includes(tVal) || rStr.includes(tVal)) {
                            target = r;
                            break;
                        }
                    }
                }
                if (!target) {
                    return finishSync({ ok: false, reason: `面板存在 ${rows.length} 条同名变量且未匹配到当前特征，防误伤已拒绝覆盖` });
                }
            } else if (rows.length === 1) {
                target = rows[0];
            }

            if (target) {
                if (String(target.value) === valStr && target.enabled !== false) {
                    return finishSync({ ok: true, action: "unchanged", envId: target.id });
                }
                doRequest("PUT", "/api/envs/" + target.id, authH, { value: valStr, enabled: true }, (uErr) => {
                    if (uErr) return finishSync({ ok: false, reason: "更新失败: " + uErr.message });
                    finishSync({ ok: true, action: "updated", envId: target.id });
                });
            } else {
                const remarks = ident && ident.val ? `MyCookieCenter (${ident.type}:${ident.val})` : "MyCookieCenter 自动同步";
                doRequest("POST", "/api/envs", authH, { name, value: valStr, group: panelGroup, remarks }, (cErr, s, cJson) => {
                    if (cErr) return finishSync({ ok: false, reason: "创建失败: " + cErr.message });
                    const newId = (cJson && cJson.data && cJson.data.id) || "";
                    finishSync({ ok: true, action: "created", envId: newId });
                });
            }
        };

        if (qJson) {
            proceed(qJson);
        } else {
            doRequest("GET", "/api/envs?names=" + encodeURIComponent(name) + "&all=1", authH, null, (err, s, j) => {
                if (err || !j) return finishSync({ ok: false, reason: "查询变量无响应" });
                proceed(j);
            });
        }
    };

    fetchToken((tErr, token) => {
        if (tErr) return finishSync({ ok: false, reason: "登录失败: " + (tErr.message || tErr) });
        const authH = { Authorization: "Bearer " + token };
        doRequest("GET", "/api/envs?names=" + encodeURIComponent(name) + "&all=1", authH, null, (gErr, status, gJson) => {
            if (status === 401) {
                $.setdata("", "daidai_panel_token_cache");
                fetchToken((rErr, rToken) => {
                    if (rErr) return finishSync({ ok: false, reason: "Token 重试刷新失败" });
                    doSync(rToken);
                });
                return;
            }
            if (gErr || !gJson) return finishSync({ ok: false, reason: "查询变量无响应" });
            doSync(token, gJson);
        });
    });
}

function isFullWeReadAuth(auth) {
    return Boolean(auth && auth.refreshToken && auth.deviceId && auth.wrVid && auth.wrSkey);
}

function buildIntegrityText(auth) {
    const hasRefresh = Boolean(auth && auth.refreshToken && auth.deviceId);
    const hasApp = Boolean(auth && auth.vid && auth.skey);
    const hasWeb = Boolean(auth && auth.wrVid && auth.wrSkey);
    if (hasRefresh && hasWeb) return "满血凭据 (已激活脱机换票与全功能任务)";
    if (hasRefresh) return "已激活脱机换票 (建议进「翻牌」补齐 Web 票据)";
    if (hasApp && hasWeb) return "App+Web 就绪 (如需永久脱机换票请退登重登抓一次 /login)";
    if (hasApp) return "App 基础凭据 (如需翻牌建议打开翻牌页；退登重登可激活脱机换票)";
    if (hasWeb) return "Web 基础凭据 (建议进「我」补齐 App 票据)";
    return "部分字段已暂存";
}

function saveAuthAndNotify(auth, tag, title, defaultSub, detailLines, onFinish) {
    $.setdata(JSON.stringify(auth), AUTH_KEY);

    const hasIdentity = Boolean(auth && (auth.vid || auth.wrVid) && (auth.skey || auth.wrSkey || auth.refreshToken));
    if (!hasIdentity) {
        $.log("[WeRead] 仅暂存局部登录字段（待 /login 响应返回 vid/skey 后完成入库）");
        if (onFinish) onFinish();
        return;
    }

    const payload = Object.assign({}, auth || {});
    if (!payload.vid && payload.wrVid) payload.vid = String(payload.wrVid);
    const preferCoin = String($.getdata("prefer_coin") || "2").trim();
    if (preferCoin) payload.prefer_coin = preferCoin;

    const integrity = buildIntegrityText(payload);

    syncToDaidai({
        name: "WEREAD_AUTH",
        value: payload,
        ident: { type: "vid", val: payload.vid },
        group: "微信读书"
    }, (res) => {
        let sub = defaultSub;
        const lines = [].concat(detailLines || []);
        lines.push(`• 凭据状态: ${integrity}`);
        if (res.ok) {
            const actText = res.action === "created" ? "已新建入库" : (res.action === "updated" ? "已更新入库" : "无变化");
            sub = "🎉 微信读书凭据已捕获并同步至呆呆面板";
            lines.push(`• 呆呆面板: WEREAD_AUTH ${actText}${res.envId ? " (ID: " + res.envId + ")" : ""}`);
        } else if (res.reason && res.reason !== "呆呆面板未配置" && res.reason !== "自动同步已关闭") {
            sub = "⚠️ 微信读书凭据已捕获 (呆呆面板同步失败)";
            lines.push(`• 呆呆同步: ${res.reason}`);
        }
        notifyOnce(tag, title, sub, lines.join("\n"));
        $.log(`[WeRead] ${sub}`);
        if (onFinish) onFinish();
    });
}

function notifyOnce(tag, title, sub, body) {
    const key = "weread_notify_" + tag;
    const last = Number($.getdata(key) || 0);
    if (Date.now() - last < NOTIFY_GAP_MS) return false;
    $.setdata(String(Date.now()), key);
    $.msg(title, sub, body);
    return true;
}

function base64DecodeUtf8(str) {
    if (typeof $base64 !== "undefined" && $base64.decode) return $base64.decode(str);
    if (typeof Buffer !== "undefined") return Buffer.from(str, "base64").toString("utf-8");
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    const clean = String(str || "").replace(/[^A-Za-z0-9+/=]/g, "").replace(/=+$/g, "");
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
    return decodeURIComponent(bytes.map(b => "%" + ("0" + b.toString(16)).slice(-2)).join(""));
}

function decodeBody(str) {
    if (!str) return null;
    try { return JSON.parse(str); } catch (e) {}
    try { return JSON.parse(base64DecodeUtf8(str)); } catch (e) {}
    return null;
}

function parseCookieStr(cookieStr) {
    const c = {};
    if (!cookieStr) return c;
    cookieStr.split(";").forEach(pair => {
        const eq = pair.indexOf("=");
        if (eq > 0) {
            const k = safeDecode(pair.slice(0, eq).trim());
            const v = safeDecode(pair.slice(eq + 1).trim());
            c[k] = v;
        }
    });
    return c;
}

function extractDeviceId(url, headers) {
    const hdrId = getHeader(headers, "deviceid");
    if (hdrId) return hdrId;
    const m = String(url || "").match(/[?&]device_?id=([a-zA-Z0-9_-]+)/i);
    return m ? m[1] : "";
}

function runCapture() {
    $.log(`[WeRead] 脚本版本 ${SCRIPT_VERSION}`);
    let url = "";
    if (typeof $request !== "undefined" && $request && $request.url) {
        url = $request.url;
    } else if (typeof $response !== "undefined" && $response && $response.url) {
        url = $response.url;
    }

    if (!url || url.indexOf("weread.qq.com") === -1) {
        $done({});
        return;
    }

    let finished = false;
    const finish = () => {
        if (finished) return;
        finished = true;
        $done({});
    };

    const headers = (typeof $request !== "undefined" && $request && $request.headers)
        ? $request.headers
        : ((typeof $response !== "undefined" && $response && $response.headers) ? $response.headers : {});
    const existing = getStoredAuth();
    let updated = false;

    // 1. 微信读书翻牌游戏 (weread.qq.com/flip-card-game)
    if (url.indexOf("://weread.qq.com/flip-card-game") !== -1) {
        const cookie = getHeader(headers, "cookie") || "";
        if (cookie) {
            const c = parseCookieStr(cookie);
            if (c.wr_vid && c.wr_skey) {
                const flipUa = getHeader(headers, "user-agent");
                const changed = (existing.wrVid !== c.wr_vid || existing.wrSkey !== c.wr_skey);
                if (changed) {
                    existing.wrVid = c.wr_vid;
                    existing.wrSkey = c.wr_skey;
                    if (!existing.vid) existing.vid = c.wr_vid;
                    if (c.wr_rt) existing.wrRt = c.wr_rt;
                    if (flipUa) existing.flipUa = flipUa;
                    existing.flipTime = Date.now();
                    saveAuthAndNotify(existing, "flip", "微信读书 · 翻牌游戏", "✅ 翻牌 Cookie 获取成功", [
                        "• wr_vid: " + c.wr_vid,
                        "• wr_skey: " + c.wr_skey.slice(0, 8) + "..."
                    ], finish);
                    return;
                }
                notifyOnce("flip", "微信读书 · 翻牌游戏", "✅ 翻牌 Cookie 有效 (未变化)",
                    "• wr_vid: " + c.wr_vid + "\n• wr_skey: " + c.wr_skey.slice(0, 8) + "...");
            }
        }
        finish();
        return;
    }

    // 2. 微信读书 App 登录接口 (/login) —— 捕获 refreshToken + deviceId
    if (url.indexOf("/login") !== -1) {
        if (typeof $request !== "undefined" && $request && $request.body) {
            const reqData = decodeBody($request.body);
            if (reqData) {
                if (reqData.deviceId && existing.deviceId !== reqData.deviceId) {
                    existing.deviceId = reqData.deviceId;
                    updated = true;
                }
                if (reqData.refreshToken && existing.refreshToken !== reqData.refreshToken) {
                    existing.refreshToken = reqData.refreshToken;
                    updated = true;
                }
                if (reqData.deviceName) existing.deviceName = reqData.deviceName;
            }
        }

        if (typeof $response !== "undefined" && $response && $response.body) {
            const respData = decodeBody($response.body);
            if (respData && respData.vid && respData.skey) {
                existing.vid = String(respData.vid);
                existing.skey = respData.skey;
                if (respData.accessToken) {
                    existing.accessToken = respData.accessToken;
                    existing.wrSkey = respData.accessToken;
                    existing.wrVid = String(respData.vid);
                }
                if (respData.refreshToken) existing.refreshToken = respData.refreshToken;
                if (respData.openId) existing.openId = respData.openId;
                existing.authTime = Date.now();
                updated = true;
            }
        }

        if (updated) {
            const hasToken = Boolean(existing.refreshToken && existing.deviceId);
            const sub = hasToken ? "✅ 登录凭证获取成功 (已激活脱机换票)" : "✅ 登录凭证已记录";
            const lines = [
                "• 账号 vid: " + (existing.vid || "已记录"),
                "• 换票凭证: " + (hasToken ? "已激活 (含 refreshToken)" : "待补全")
            ];
            saveAuthAndNotify(existing, "login", "微信读书 · App端", sub, lines, finish);
            return;
        }

        finish();
        return;
    }

    // 3. 微信读书 App 免费图书馆与常规 API
    const isFree = url.indexOf("/free/library/list") !== -1 || url.indexOf("/checkfreequalify") !== -1;
    const vid = getHeader(headers, "vid");
    const skey = getHeader(headers, "skey");

    if (vid && skey) {
        const basever = getHeader(headers, "basever");
        const channelid = getHeader(headers, "channelid");
        const ua = getHeader(headers, "user-agent");
        const deviceId = extractDeviceId(url, headers);

        const changed = (existing.vid !== String(vid) || existing.skey !== skey
            || (basever && existing.basever !== basever)
            || (channelid && existing.channelid !== channelid)
            || (ua && existing.ua !== ua)
            || (deviceId && existing.deviceId !== deviceId));

        const tag = isFree ? "free" : "app";
        const title = isFree ? "微信读书 · 免费图书馆" : "微信读书 · App端";

        if (changed) {
            existing.vid = String(vid);
            existing.skey = skey;
            if (basever) existing.basever = basever;
            if (channelid) existing.channelid = channelid;
            if (ua) existing.ua = ua;
            if (deviceId) existing.deviceId = deviceId;
            if (isFree) existing.freeTime = Date.now();
            else existing.authTime = Date.now();

            saveAuthAndNotify(existing, tag, title, "✅ App 凭据已更新", [
                "• vid: " + vid,
                "• skey: " + skey.slice(0, 4) + "****"
            ], finish);
            return;
        }

        notifyOnce(tag, title, "✅ App 凭据有效 (未变化)",
            "• vid: " + vid + "\n• skey: " + skey.slice(0, 4) + "****");
    } else if (url.indexOf("i.weread.qq.com") !== -1) {
        $.log("[WeRead] 本次请求未携带 vid/skey，未更新凭据: " + url.split("?")[0]);
    }

    finish();
}

if (typeof $request !== "undefined" || typeof $response !== "undefined") {
    runCapture();
}

function Env(name) {
    this.name = name;
    this.getdata = function (k) {
        if (typeof $persistentStore !== "undefined") return $persistentStore.read(k);
        if (typeof $prefs !== "undefined") return $prefs.valueForKey(k);
        return null;
    };
    this.setdata = function (v, k) {
        if (typeof $persistentStore !== "undefined") return $persistentStore.write(v, k);
        if (typeof $prefs !== "undefined") return $prefs.setValueForKey(v, k);
        return false;
    };
    this.msg = function (t, s, b) {
        if (typeof $notification !== "undefined" && $notification && $notification.post) {
            $notification.post(t, s, b);
        } else if (typeof $notify !== "undefined") {
            $notify(t, s, b);
        }
        console.log(`[通知] ${t} - ${s}: ${b}`);
    };
    this.log = function (msg) { console.log(msg); };
}

if (typeof module !== "undefined" && module.exports) {
    module.exports = { isFullWeReadAuth, saveAuthAndNotify, saveCompleteAuthForTest: saveAuthAndNotify };
}
