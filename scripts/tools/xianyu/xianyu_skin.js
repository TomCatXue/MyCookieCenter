/**
 * XianyuSkin: 闲鱼皮肤本地注入（BiliTheme 同款架构 v0.2）
 *
 * 交互：进闲鱼皮肤中心，点开任意皮肤详情页 → 自动采集该皮肤素材到本地存储 →
 *       之后打开聊天/闲鱼号等页面，自动注入对应部件素材（仅自己可见，服务端无感）。
 *
 * 两条拦截：
 *   1. theme.detail  → 采集（不修改响应，只读素材写进 $persistentStore）
 *   2. instance.list → 注入（按请求 assetType 注入假资产，wearing=true）
 *
 * assetType 映射（从 skinManage.js 挖出，packageContents 固定顺序一一对应）：
 *   packageContents[0] 头像挂件    → pendant         = 11
 *   packageContents[1] 聊天气泡    → chatBubble      = 2
 *   packageContents[2] 聊天背景    → chatBackground  = 1
 *   packageContents[3] 闲鱼号背景  → xyhBackground   = 6
 *   packageContents[4] 闲鱼号昵称  → xyhNickname     = 7
 *   packageContents[5] 闲鱼号关注按钮 → xyhFollowButton = 8
 *   packageContents[6] 闲鱼号导航  → xyhNavigationBar = 9
 *   packageContents[7] 底部导航栏  → appTabAura      = 13
 *   packageContents[8] 我的页面氛围 → myTabAura      = 14
 *   皮肤套装整体（theme 本身）      → skin            = 12
 *
 * MITM hostname: acs.m.goofish.com
 */
const VERSION = "0.2.0";
const STORAGE_KEY = "XianyuSkin";

/* packageContents 顺序 → assetType */
const PART_ORDER = [11, 2, 1, 6, 7, 8, 9, 13, 14];

/* assetType → 中文名（日志用） */
const PART_NAME = {
  11: "头像挂件", 2: "聊天气泡", 1: "聊天背景", 6: "闲鱼号背景",
  7: "闲鱼号昵称", 8: "闲鱼号关注按钮", 9: "闲鱼号导航",
  13: "底部导航栏", 14: "我的页面氛围", 12: "皮肤套装",
};

/* 平台适配 */
const $app = typeof $loon !== "undefined" ? "Loon"
  : typeof $environment !== "undefined" && $environment["surge-version"] ? "Surge"
  : typeof $task !== "undefined" ? "Quantumult X"
  : typeof $environment !== "undefined" && $environment["stash-version"] ? "Stash"
  : typeof Egern !== "undefined" ? "Egern"
  : "Unknown";

function storeRead() {
  let raw;
  try {
    if ($app === "Quantumult X") raw = $prefs.valueForKey(STORAGE_KEY);
    else raw = $persistentStore.read(STORAGE_KEY);
  } catch (e) { raw = null; }
  if (typeof raw !== "string") return raw ?? {};
  try { return JSON.parse(raw); } catch (e) { return {}; }
}

function storeWrite(obj) {
  const raw = JSON.stringify(obj);
  try {
    if ($app === "Quantumult X") $prefs.setValueForKey(raw, STORAGE_KEY);
    else $persistentStore.write(raw, STORAGE_KEY);
  } catch (e) {}
}

function doneResponse(status, headers, body) {
  $done({ status, headers, body });
}

/* 从 mtop 请求体解析出参数（支持 data=urlencoded 或 base64 或明文 JSON） */
function parseReqBody() {
  let raw = "";
  try {
    if ($request && $request.body) raw = typeof $request.body === "string" ? $request.body : "";
  } catch (e) {}
  if (!raw) return {};
  let decoded = raw;
  try {
    if (decoded.indexOf("data=") === 0) decoded = decoded.slice(5);
    if (/^[A-Za-z0-9+/=]+$/.test(decoded)) {
      try { decoded = decodeURIComponent(escape(atob(decoded))); } catch (e) {}
    }
    decoded = decodeURIComponent(decoded);
  } catch (e) {}
  try { return JSON.parse(decoded); } catch (e) { return {}; }
}

/* 判断响应 api 名 */
function respApi(data) {
  return data && data.api ? data.api : "";
}

/* 从 theme.detail 响应采集素材 */
function collectTheme(data) {
  try {
    const ip = data.data && data.data.ip;
    if (!ip) return false;
    const themeList = ip.themeList || [];
    if (!themeList.length) return false;

    // 取第一个（最高档，通常是 SSR/UR）
    const th = themeList[0];
    const themeId = String(th.id);
    const parts = {};

    const pcs = th.packageContents || [];
    for (let i = 0; i < PART_ORDER.length && i < pcs.length; i++) {
      const assetType = PART_ORDER[i];
      const pc = pcs[i];
      parts[assetType] = {
        icon: pc.icon || "",
        preview: pc.previewImage || "",
      };
    }

    // 皮肤套装整体：用 theme 的主图/背景图 + 主题色
    if (th.mainPic || th.backgroundPic) {
      parts[12] = {
        icon: th.mainPic || "",
        preview: th.backgroundPic || th.mainPic || "",
        themeColor: th.themeColor || "",
      };
    }

    const saved = {
      themeId: themeId,
      ipId: String(ip.ipId || th.ipId || ""),
      name: th.name || ip.title || "",
      themeColor: th.themeColor || "",
      parts: parts,
      savedAt: Date.now(),
    };

    storeWrite(saved);
    console.log(`[XianyuSkin] 已采集皮肤:「${saved.name}」(themeId=${themeId}, ${Object.keys(parts).length} 个部件)`);
    return true;
  } catch (e) {
    console.log(`[XianyuSkin] 采集失败: ${e && e.message ? e.message : e}`);
    return false;
  }
}

/* 构造一条「穿戴中」的假资产 */
function buildFakeAsset(saved, assetType) {
  const part = saved.parts[assetType];
  if (!part) return null;
  const now = Date.now();
  const fakeId = 900000 + assetType;
  const name = `${saved.name}·${PART_NAME[assetType] || ("assetType" + assetType)}`;
  return {
    assetId: fakeId,
    assetType: assetType,
    coverUrl: part.icon,
    details: [{
      canTransfer: false,
      canWear: true,
      expireTime: now + 365 * 24 * 3600 * 1000,
      grantTime: now - 1000,
      instanceId: fakeId,
      operateId: `p#${assetType}#${fakeId}`,
      status: "USING",
      wearing: true,
    }],
    instanceCount: 1,
    lifeType: "PERMANENT",
    materials: {
      previewUrl: part.preview,
      optionUrl: part.icon,
    },
    name: name,
    previewUrl: part.preview,
    recordModel: "LEGACY_PERMANENT",
    transferable: false,
    wearState: "FULL",
    wearing: true,
  };
}

(async () => {
  try {
    let rawBody = $response.body;
    if (typeof rawBody !== "string" || rawBody.length === 0) { $done({}); return; }

    let data;
    try { data = JSON.parse(rawBody); } catch (e) { $done({}); return; }

    const api = respApi(data);

    /* ===== 拦截 1: theme.detail → 采集 ===== */
    if (api === "mtop.idle.user.dress.theme.detail") {
      collectTheme(data);
      $done({}); // 不修改原响应，只采集
      return;
    }

    /* ===== 拦截 2: instance.list → 注入 ===== */
    if (api === "mtop.idle.user.dress.instance.list") {
      const saved = storeRead();
      if (!saved || !saved.parts) { $done({}); return; }

      const req = parseReqBody();
      const assetType = req.assetType !== undefined ? Number(req.assetType) : null;
      if (assetType === null || !saved.parts[assetType]) { $done({}); return; }

      const fake = buildFakeAsset(saved, assetType);
      if (!fake) { $done({}); return; }

      data.data = data.data || {};
      data.data.data = [fake];
      data.data.hasNext = false;

      const body = JSON.stringify(data);
      const headers = $response.headers || {};
      headers["content-type"] = "application/json; charset=utf-8";
      delete headers["content-length"];
      delete headers["Content-Length"];
      delete headers["content-encoding"];
      delete headers["Content-Encoding"];

      console.log(`[XianyuSkin] 注入成功:「${saved.name}」${PART_NAME[assetType] || ""}(assetType=${assetType})`);
      doneResponse($response.status || 200, headers, body);
      return;
    }

    // 其他接口放行
    $done({});
  } catch (err) {
    console.log(`[XianyuSkin] 异常放行: ${err && err.message ? err.message : err}`);
    $done({});
  }
})();
