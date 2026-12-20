/*
 * 美团 · 酒旅首页请求前置净化脚本
 *
 * @Author: nono, TomCatXue
 * @Version: 2026-12-20.r3
 * @Updated: 2026-12-20
 *
 * 作用：
 *   仅拦截酒店 / 机票 / 火车票频道首页（/channel/homepage/(accommodation|traffic)）的 POST 请求体。
 *   景点游玩与旅游度假（/channel/homepage/travel）已完全放行不干预。
 *   因 Loon 新版 Rewrite 的 if 条件暂不支持读取 ${request.body}，此处保留轻量 JS 检查 moduleParamList：
 *   - 若请求不包含 "searcher-base" 或 "capsule-word"（即纯营销/推荐大包），在请求阶段直接本地返回空列表；
 *   - 若包含搜索框模块，则原样放行给上游，响应阶段由 loon/Meituan.plugin 内置 response.json.jq 原生裁剪。
 *
 * 提示：
 *   原上游脚本中的 adBanner / queryTrafficDiscountInfo / bottom-bar/assist 死分支已移除，
 *   对应接口均已在插件 [Rewrite] 段改用 response.body.mock("json", ..., 200) 前置秒回。
 *
 * Loon:
 * [Script]
 * request if ${url} ~= /^https:\/\/apihotel\.meituan\.com\/channel\/homepage\/(?:accommodation|traffic)/i && ${request.method} == "POST" then script("meituan.js") with tag="美团·酒旅请求净化", timeout=10, requires_body=true
 *
 * Surge:
 * [Script]
 * meituan-travel-req = type=http-request,pattern=^https:\/\/apihotel\.meituan\.com\/channel\/homepage\/(?:accommodation|traffic),requires-body=1,max-size=0,script-path=meituan.js
 *
 * Quantumult X:
 * [rewrite_local]
 * ^https:\/\/apihotel\.meituan\.com\/channel\/homepage\/(?:accommodation|traffic) url script-request-body meituan.js
 * [mitm]
 * hostname = apihotel.meituan.com
 *
 * Stash:
 * [Script]
 * meituan-travel-req = type=http-request,pattern=^https:\/\/apihotel\.meituan\.com\/channel\/homepage\/(?:accommodation|traffic),requires-body=true,script-path=meituan.js
 */
(function () {
  "use strict";

  const SCRIPT_VERSION = "2026-12-20.r3";
  const KEEP_MODULES = {
    "searcher-base": true,
    "capsule-word": true,
  };
  const EMPTY_BODY = '{"code":20000,"msg":"OK","moduleDataList":[]}';

  if (
    typeof $done !== "function" ||
    typeof $request !== "object" ||
    !$request ||
    typeof $request.body !== "string" ||
    !$request.body
  ) {
    if (typeof $done === "function") $done({});
    return;
  }

  try {
    const payload = JSON.parse($request.body);
    const list = payload && Array.isArray(payload.moduleParamList)
      ? payload.moduleParamList
      : [];

    if (list.length === 0) {
      $done({});
      return;
    }

    let keep = false;
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (item && typeof item.moduleId === "string" && KEEP_MODULES[item.moduleId]) {
        keep = true;
        break;
      }
    }

    if (!keep) {
      if (typeof console !== "undefined" && console.log) {
        console.log(`[Meituan] v${SCRIPT_VERSION} short-circuit ${list.length} non-search modules`);
      }
      $done({
        response: {
          status: 200,
          headers: { "Content-Type": "application/json; charset=utf-8" },
          body: EMPTY_BODY,
        },
      });
      return;
    }

    $done({});
  } catch (err) {
    if (typeof console !== "undefined" && console.log) {
      console.log(`[Meituan] v${SCRIPT_VERSION} passthrough on parse error: ${err && err.message}`);
    }
    $done({});
  }
})();
