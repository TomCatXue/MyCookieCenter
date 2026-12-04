/**
 * 腾讯视频 · 装扮中心换肤白嫖测试
 *
 * 目的：验证「穿一个没买过的付费装扮」服务端放不放行。
 * 手动触发一次，拿现有 cookie 构造 WearSkus 请求，把服务端完整返回打进通知。
 *
 * 用法：Loon 里配一条 cron 手动跑，或本地脚本执行一次。
 * 依赖：先跑过 TencentVideoCheckin 抓到的 cookie（键 tenvideo_cookie）。
 *
 * 结果解读（看日志里的 ret / err_code / msg）：
 *   ret=0          → 穿上了（白嫖成立！）
 *   ret=非0        → 被拒，看 msg 判断是「无权限」还是「参数错」
 *   解析错误        → 请求体格式不对，需要调字段名/类型
 */

const $ = new Env("腾讯视频换肤测试");

// ---------- 存储键（与 tenvideo.js 共用） ----------
const COOKIE_KEY = "tenvideo_cookie";

// ---------- g_tk 算法（用 vusession 算，与签到脚本一致） ----------
// 手机号登录的字段名是 v_vusession，QQ 是 vqq_vusession，裸 vusession 也可能存在
// 按优先级取第一个非空的（g_tk 只要值对，字段名无所谓）
function pickVusession(cookie) {
    const names = ["vqq_vusession", "v_vusession", "vusession"];
    for (const n of names) {
        const m = new RegExp(`(?:^|;)\\s*${n}=([^;]*)`).exec(cookie || "");
        if (m && m[1]) return m[1];
    }
    return "";
}
function gtkOf(cookie) {
    const skey = pickVusession(cookie) || "";
    let hash = 5381;
    for (let i = 0; i < skey.length; i++) hash += (hash << 5) + skey.charCodeAt(i);
    return hash & 0x7fffffff;
}

// ---------- 测试配置 ----------
// 从 Loon 插件参数读 pkg_id / sku_id（不传则用下面的默认付费装扮）
// 付费装扮：pkg 1718 = 赵凌真人动态装扮礼包（9.9元，obtain_type=1）
// sku 5394 = 个人中心皮肤（sku_type=3）
const ARG = typeof $argument === "object" && $argument ? $argument : {};
const TEST = {
    pkg_id: String(ARG.pkg_id || "1718"),
    sku_ids: [String(ARG.sku_id || "5394")],
    is_undress: ARG.is_undress === true || ARG.is_undress === "true",
    has_app_icon: 0,
};

// ---------- 发请求 ----------
// 注意：dressing_center 系列接口（SkinMall/WearSkus）走 trpc 但【不带 g_tk】，
// 抓包实测 GetSellingSkinPackages 等兄弟接口的 URL 里没有 g_tk 参数。
// 之前加了 g_tk 反而导致网关返回 10401。
function wearSkus(cookie) {
    return new Promise((resolve) => {
        const url = `https://pbaccess.video.qq.com/trpc.video_snsinfra.dressing_center.AppDressingCenter/WearSkus`;
        const body = JSON.stringify(TEST);

        $.log(`[wear] URL = ${url}`);
        $.log(`[wear] BODY = ${body}`);

        $.post(
            {
                url,
                headers: {
                    Cookie: cookie,
                    accept: "application/json, text/plain, */*",
                    "accept-language": "zh-CN,zh;q=0.9",
                    "content-type": "application/json",
                    origin: "https://m.v.qq.com",
                    referer: "https://m.v.qq.com/",
                    "User-Agent":
                        "Mozilla/5.0 (iPhone; CPU iPhone OS 27_0_1 like Mac OS X) AppleWebKit/537.51.1 (KHTML, like Gecko) Mobile/11A465 QQLiveBrowser/9.04.90 AppType/UN WebKitCore/WKWebView iOS cellPhone/iPhone 16e AppBuild/25247",
                },
                body,
            },
            (err, resp, data) => {
                if (err) {
                    $.log(`[wear] HTTP 错误: ${$.toStr(err)}`);
                    return resolve({ err: String(err) });
                }
                $.log(`[wear] HTTP ${resp && resp.status} 响应原文: ${String(data).slice(0, 2000)}`);
                resolve(typeof data === "string" ? safeJSON(data) : data);
            }
        );
    });
}

function safeJSON(s) {
    try { return JSON.parse(s); } catch { return { raw: s }; }
}

// ---------- 入口 ----------
(async () => {
    const cookie = $.getdata(COOKIE_KEY);
    if (!cookie) {
        notify("❌ 换肤测试", "没有 Cookie，先跑腾讯视频签到抓一次");
        return;
    }

    const hasVusession = pickVusession(cookie);
    $.log(`[wear] cookie 长度=${cookie.length} vusession=${hasVusession ? "有" : "无"}`);
    if (!hasVusession) {
        notify("❌ 换肤测试", "cookie 里没有 vusession");
        return;
    }

    const res = await wearSkus(cookie);

    // 解析结果
    const code = res && (res.err_code !== undefined ? res.err_code : res.ret !== undefined ? res.ret : res.errcode);
    const msg = (res && (res.err_msg || res.msg)) || "";
    const raw = res && res.raw;

    if (raw) {
        notify("⚠️ 换肤测试 · 响应非 JSON", raw.slice(0, 500));
    } else if (code === 0) {
        notify("🎉 换肤测试 · 穿上了！", `ret=0，白嫖成立。响应：${$.toStr(res).slice(0, 300)}`);
    } else {
        notify(`❌ 换肤测试 · 被拒`, `ret=${code}${msg ? " " + msg : ""}\n\n完整响应：${$.toStr(res).slice(0, 500)}`);
    }

    $.done();
})()
    .catch((e) => {
        $.logErr(e);
        notify("❌ 换肤测试异常", e.message || String(e));
        $.done();
    });

function notify(title, body) {
    $.log(`[通知] ${title} · ${body}`);
    $.msg($.name, title, body || "");
}

// ---------- Env 兼容层（精简版，Loon/Node 通用） ----------
function Env(t) {
    const getEnv = () =>
        typeof $loon !== "undefined" ? "Loon"
        : typeof module !== "undefined" && module.exports ? "Node.js"
        : typeof $task !== "undefined" ? "Quantumult X"
        : undefined;
    const isNode = () => getEnv() === "Node.js";
    return new (class {
        constructor(name) {
            this.name = name;
            this.data = {};
        }
        getdata(k) {
            if (isNode()) { try { return JSON.parse(require("fs").readFileSync("box.dat", "utf8"))[k]; } catch { return null; } }
            if (typeof $persistentStore !== "undefined") return $persistentStore.read(k);
            if (typeof $prefs !== "undefined") return $prefs.valueForKey(k);
            return this.data[k] || null;
        }
        setdata(v, k) {
            if (isNode()) { this.data[k] = v; try { require("fs").writeFileSync("box.dat", JSON.stringify(this.data)); } catch {} return true; }
            if (typeof $persistentStore !== "undefined") return $persistentStore.write(v, k);
            if (typeof $prefs !== "undefined") return $prefs.setValueForKey(v, k);
            this.data[k] = v;
            return true;
        }
        get(opts, cb) {
            if (isNode()) {
                const https = require("https");
                const u = new URL(opts.url);
                https.get(opts.url, { headers: opts.headers || {} }, (r) => {
                    let d = ""; r.on("data", (c) => (d += c)); r.on("end", () => cb(null, r, d));
                }).on("error", (e) => cb(e, null, null));
                return;
            }
            $httpClient.get(opts, cb);
        }
        post(opts, cb) {
            if (isNode()) {
                const https = require("https");
                const u = new URL(opts.url);
                const req = https.request(opts.url, { method: "POST", headers: opts.headers || {} }, (r) => {
                    let d = ""; r.on("data", (c) => (d += c)); r.on("end", () => cb(null, r, d));
                });
                req.on("error", (e) => cb(e, null, null));
                req.write(opts.body || "");
                req.end();
                return;
            }
            $httpClient.post(opts, cb);
        }
        log(...a) { console.log(a.join(" ")); }
        logErr(e) { console.log("❗", e && e.stack ? e.stack : e); }
        toStr(o) { try { return JSON.stringify(o); } catch { return String(o); } }
        msg(title, sub, body) {
            if (typeof $notification !== "undefined") $notification.post(title, sub, body);
            console.log("📣", title, sub, body);
        }
        done() {
            if (typeof $done !== "undefined") $done({});
            else if (isNode()) process.exit(0);
        }
    })(t);
}
