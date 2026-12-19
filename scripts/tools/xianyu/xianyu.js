/*
 * 闲鱼 · 全量净化脚本
 *
 * @Author: 奶思, TomCatXue
 * @Version: 2026-12-19.r4
 * @Updated: 2026-12-19 16:05
 *
 * 适配版本：闲鱼 7.26.10 (54575404) / 7.29.50 (60796085)
 * 说明：
 *   - 明确硬广（idle_ad_*、isAliMaMaAD、广告卡片模板）及个人页底部无关模块（闲鱼游戏、闲鱼币、免费短剧、现金签到、card2025/card2026/Basic_Native_my_community）常驻直接删除，不依赖开关；
 *   - 开屏、三方广告 SDK（BeiZi / OneDJX 短剧 / Tanx / 字节监控）及激励短剧接口由插件直拒；
 *   - 5 个精简开关控制页面/功能精简：HideHomeTabs / CleanHomeFeed / CleanPersonalPage / CleanSearchPromos / CleanExtraPromos。
 *
 * Loon:
 * [Script]
 * response if ${url} ~= /^https:\/\/(?:g-)?acs\.m\.goofish\.com\/gw\/mtop\.taobao\.idlehome\.home\.nextfresh\//i then script("xianyu.js", {${HideHomeTabs}, ${CleanHomeFeed}}) with requires_body=true
 *
 * Surge:
 * [Script]
 * xianyu = type=http-response,pattern=^https:\/\/(?:g-)?acs\.m\.goofish\.com\/gw\/mtop\.taobao\.idlehome\.home\.(?:nextfresh|circle\.list|tabentry), requires-body=1, max-size=0, script-path=xianyu.js, argument=[{HideHomeTabs},{CleanHomeFeed},{CleanPersonalPage},{CleanSearchPromos},{CleanExtraPromos}]
 *
 * Quantumult X:
 * [rewrite_local]
 * ^https:\/\/(?:g-)?acs\.m\.goofish\.com\/gw\/mtop\.taobao\.idlehome\.home\.nextfresh\/ url script-response-body xianyu.js
 * [mitm]
 * hostname = acs.m.goofish.com, g-acs.m.goofish.com
 *
 * Stash:
 * [Script]
 * xianyu = type=http-response,pattern=^https:\/\/(?:g-)?acs\.m\.goofish\.com\/gw\/mtop\.taobao\.idlehome\.home\.nextfresh\/, requires-body=true, max-size=0, script-path=xianyu.js, argument=[{HideHomeTabs},{CleanHomeFeed},{CleanPersonalPage},{CleanSearchPromos},{CleanExtraPromos}]
 */
(function () {
  "use strict";

  const SCRIPT_VERSION = "2026-12-19.r4";
  const DEFAULTS = {
    HideHomeTabs: true,
    CleanHomeFeed: true,
    CleanPersonalPage: true,
    CleanSearchPromos: true,
    CleanExtraPromos: true
  };

  if (
    typeof $response !== "object" ||
    !$response ||
    !$response.body ||
    typeof $request !== "object" ||
    !$request ||
    !$request.url
  ) {
    $done({});
    return;
  }

  const url = String($request.url);
  const args = normalizeArguments(
    typeof $argument === "undefined" ? {} : $argument
  );

  const on = (name) => {
    let value = Object.prototype.hasOwnProperty.call(args, name)
      ? args[name]
      : undefined;
    if (
      value === undefined &&
      typeof $persistentStore !== "undefined" &&
      $persistentStore &&
      typeof $persistentStore.read === "function"
    ) {
      value = $persistentStore.read(name);
    }
    if (value === undefined) value = DEFAULTS[name];
    return value === true || value === "true" || value === 1 || value === "1";
  };

  const hideHomeTabs = on("HideHomeTabs");
  const cleanHomeFeed = on("CleanHomeFeed");
  const cleanPersonalPage = on("CleanPersonalPage");
  const cleanSearchPromos = on("CleanSearchPromos");
  const cleanExtraPromos = on("CleanExtraPromos");

  let root;
  try {
    root = typeof $response.body === "string"
      ? JSON.parse($response.body)
      : $response.body;
  } catch (error) {
    $done({});
    return;
  }

  if (!root || typeof root !== "object") {
    $done({});
    return;
  }

  let changed = false;

  if (isHomeFeed(url)) {
    changed = cleanHomeFeedResponse(root, hideHomeTabs, cleanHomeFeed) || changed;
  } else if (isHomeTabList(url)) {
    changed = cleanHomeTabResponse(root, hideHomeTabs) || changed;
  } else if (isHomeUpperOrStrategy(url)) {
    changed = cleanHomeUpperOrStrategyResponse(root, url, cleanHomeFeed) || changed;
  } else if (isPersonalPage(url)) {
    changed = cleanPersonalResponse(root, cleanPersonalPage, cleanExtraPromos) || changed;
  } else if (isSearchShade(url)) {
    changed = cleanSearchShadeResponse(root, cleanSearchPromos) || changed;
  } else if (isSearchResponse(url)) {
    changed = cleanSearchResponse(root, cleanSearchPromos) || changed;
  } else {
    changed = cleanExtraResponse(root, url, cleanExtraPromos) || changed;
  }

  if (!changed) {
    $done({});
    return;
  }

  const headers = stripEncodingHeaders($response.headers);
  const result = { body: JSON.stringify(root) };
  if (Object.keys(headers).length > 0) result.headers = headers;
  console.log(`[XianYu] ${SCRIPT_VERSION} cleaned ${url.split("?")[0]}`);
  $done(result);

  function normalizeArguments(value) {
    const result = {};
    if (value && typeof value === "object" && !Array.isArray(value)) {
      Object.keys(value).forEach((key) => {
        result[key] = value[key];
      });
      return result;
    }
    if (typeof value !== "string" || value.trim().length === 0) return result;
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        Object.keys(parsed).forEach((key) => {
          result[key] = parsed[key];
        });
        return result;
      }
    } catch (error) {
      value.split("&").forEach((pair) => {
        const parts = pair.split("=");
        if (parts.length === 2 && parts[0].trim()) {
          result[parts[0].trim()] = parts[1].trim();
        }
      });
    }
    return result;
  }

  function stripEncodingHeaders(source) {
    const headers = {};
    if (!source || typeof source !== "object") return headers;
    Object.keys(source).forEach((key) => {
      const lower = key.toLowerCase();
      if (lower !== "content-encoding" && lower !== "content-length") {
        headers[key] = source[key];
      }
    });
    return headers;
  }

  function isHomeFeed(target) {
    return /\/mtop\.taobao\.idlehome\.home\.nextfresh(?:\/|\?|$)/i.test(target);
  }

  function isHomeTabList(target) {
    return /\/mtop\.taobao\.idlehome\.home\.(?:circle\.list|tabentry)(?:\/|\?|$)/i.test(target);
  }

  function isHomeUpperOrStrategy(target) {
    return /\/(?:mtop\.taobao\.wireless\.home\.xianyu\.awesome\.get|mtop\.taobao\.idle\.home\.whale\.modulet|mtop\.taobao\.idle\.common\.whale\.modulet|mtop\.taobao\.idlehome\.widget\.refresh\.get|mtop\.taobao\.idle\.user\.strategy\.(?:list|get|report))(?:\/|\?|$)/i.test(target);
  }

  function isPersonalPage(target) {
    return /\/mtop\.idle\.(?:user|seller)\.page\.my\.adapter(?:\/|\?|$)/i.test(target);
  }

  function isSearchShade(target) {
    return /\/(?:mtop\.taobao\.idlemtopsearch\.(?:search\.shade|ai\.search\.shade|detailpage\.search\.shade|item\.search\.activate)|mtop\.taobao\.idle\.(?:trend\.search\.shade|safari\.shade\.get|item\.search\.activate))(?:\/|\?|$)/i.test(target);
  }

  function isSearchResponse(target) {
    return /\/(?:mtop\.taobao\.idlemtopsearch\.(?:search|generalpage\.query)|mtop\.taobao\.idle\.trend\.search\.result)(?:\/|\?|$)/i.test(target);
  }

  function cleanHomeFeedResponse(object, hideTabs, cleanWidgets) {
    const data = object.data;
    if (!data || typeof data !== "object") return false;
    let didChange = false;

    // 首页信息流中的明确硬广常驻必删；运营/推广位随 CleanHomeFeed 开关清理
    const checker = cleanWidgets ? isPromoSection : isHardAdSection;
    didChange = filterArray(data, "sections", (item) => !checker(item)) || didChange;

    if (cleanWidgets) {
      if (Object.prototype.hasOwnProperty.call(data, "widgetReturnDO")) {
        delete data.widgetReturnDO;
        didChange = true;
      }
      if (Object.prototype.hasOwnProperty.call(data, "bannerReturnDO")) {
        delete data.bannerReturnDO;
        didChange = true;
      }
    }

    if (hideTabs && Array.isArray(data.homeTopList) && data.homeTopList.length > 0) {
      data.homeTopList = [];
      didChange = true;
    }

    return didChange;
  }

  function cleanHomeTabResponse(object, hideTabs) {
    if (!hideTabs || !object.data || typeof object.data !== "object") return false;
    const data = object.data;
    let didChange = false;

    if (Array.isArray(data.circleList)) {
      const next = data.circleList.filter((item) => {
        const id = String(item && item.circleId);
        return id === "1" || id === "2";
      });
      if (next.length !== data.circleList.length) {
        data.circleList = next;
        didChange = true;
      }
    }

    didChange = filterArray(data, "headList", isMainHead) || didChange;
    if (data.next && typeof data.next === "object") {
      didChange = filterArray(data.next, "headList", isMainHead) || didChange;
    }

    if (
      didChange &&
      data.selectedCircleId !== undefined &&
      String(data.selectedCircleId) !== "1" &&
      String(data.selectedCircleId) !== "2"
    ) {
      data.selectedCircleId = "2";
    }

    if (Array.isArray(data.tabConfig)) {
      const next = data.tabConfig.filter((tab) => {
        const id = String((tab && tab.tabId) || "");
        const api = String((tab && tab.apiName) || "");
        const title = String((tab && tab.title) || "");
        return id === "main" || /home\.nextfresh/i.test(api) || title === "推荐";
      });
      if (next.length !== data.tabConfig.length) {
        data.tabConfig = next;
        didChange = true;
      }
      if (
        didChange &&
        data.selectedTabId !== undefined &&
        String(data.selectedTabId) !== "main"
      ) {
        data.selectedTabId = "main";
      }
    }

    return didChange;
  }

  function isMainHead(item) {
    const code = String((item && item.bizCode) || "");
    return code === "main" || code === "recycle";
  }

  function cleanHomeUpperOrStrategyResponse(object, target, cleanWidgets) {
    if (/\/mtop\.taobao\.idle\.user\.strategy\./i.test(target)) {
      if (cleanWidgets && Object.prototype.hasOwnProperty.call(object, "data")) {
        delete object.data;
        return true;
      }
      return false;
    }

    const data = object.data;
    if (!data || typeof data !== "object") return false;
    let didChange = false;

    // 7.26.10 热启动上区 (whale.modulet) 与冷启动上区 (xianyu.awesome.get)：保留金刚位等功能区，仅移除硬广及横幅推广
    const checker = cleanWidgets ? isHomeUpperPromoSection : isHardAdSection;
    if (data.container && typeof data.container === "object") {
      didChange = filterArray(data.container, "sections", (s) => !checker(s)) || didChange;
      didChange = filterArray(data.container, "extSections", (s) => !checker(s)) || didChange;
    }
    didChange = filterArray(data, "sections", (s) => !checker(s)) || didChange;
    didChange = filterArray(data, "widgets", (s) => !checker(s)) || didChange;
    didChange = filterArray(data, "list", (s) => !checker(s)) || didChange;

    if (cleanWidgets && /\/mtop\.taobao\.idlehome\.widget\.refresh\.get/i.test(target)) {
      if (Array.isArray(data.sections) && data.sections.length > 0) {
        data.sections = [];
        didChange = true;
      }
    }

    return didChange;
  }

  function isHomeUpperPromoSection(section) {
    if (isPromoSection(section)) return true;
    const meta = readSectionMeta(section);
    return /(?:fish_mini_app_banner|fish_home_user_retention|activity|banner|popup|float)/i.test(
      `${meta.template} ${meta.sectionCode} ${meta.key}`
    );
  }

  function cleanPersonalResponse(object, cleanPage, cleanExtra) {
    const data = object.data;
    if (!data || typeof data !== "object") return false;
    let didChange = false;

    const checker = cleanPage ? isPersonalPromoSection : isPersonalDirectDeleteSection;
    if (data.container && typeof data.container === "object") {
      didChange = filterArray(data.container, "sections", (s) => !checker(s)) || didChange;
      didChange = filterArray(data.container, "extSections", (s) => !checker(s)) || didChange;
    }
    didChange = filterArray(data, "sections", (s) => !checker(s)) || didChange;
    didChange = filterArray(data, "extSections", (s) => !checker(s)) || didChange;
    didChange = filterArray(data, "ability", (item) => !isPersonalAbilityPromo(item, cleanPage, cleanExtra)) || didChange;

    return didChange;
  }

  function isPersonalAbilityPromo(item, cleanPage, cleanExtra) {
    if (typeof item === "string") {
      return Boolean((cleanPage || cleanExtra) && /^(?:feeds|recommend|guess|game|coin|promotion|marketing)$/i.test(item));
    }
    return cleanPage ? isPersonalPromoSection(item) : isPersonalDirectDeleteSection(item);
  }

  function isCorePersonalSection(meta) {
    return (
      /^(?:user\d*|trade\d*|entry\d*)$/i.test(meta.sectionCode) ||
      /^my_fy\d+_(?:user_info|trade|tools)$/i.test(meta.template)
    );
  }

  function isPersonalDirectDeleteSection(section) {
    if (isHardAdSection(section)) return true;
    const meta = readSectionMeta(section);
    if (isCorePersonalSection(meta)) return false;

    if (
      /^(?:card\d{4}|recycle\d{4,}|community)$/i.test(meta.sectionCode) ||
      /^(?:my_fy\d+_(?:recycle|community)|fish_my_banner_card_\d+|Basic_Native_my_community)$/i.test(meta.template) ||
      /^(?:Basic_Native_my_community)$/i.test(meta.render) ||
      /(?:fish_my_banner|fish_my_player_card|Basic_Native_my_community)/i.test(`${meta.template} ${meta.render} ${meta.sectionCode}`)
    ) {
      return true;
    }

    if (section && section.item && typeof section.item === "object") {
      if (Object.prototype.hasOwnProperty.call(section.item, "coin")) {
        return true;
      }
      if (hasDirectDeleteCardSignal(section.item, 0)) {
        return true;
      }
    }
    return false;
  }

  function hasDirectDeleteCardSignal(value, depth) {
    if (!value || typeof value !== "object" || depth > 5) return false;
    if (Array.isArray(value)) {
      return value.some((item) => hasDirectDeleteCardSignal(item, depth + 1));
    }
    const keys = Object.keys(value);
    for (let index = 0; index < keys.length; index += 1) {
      const val = value[keys[index]];
      if (typeof val === "string") {
        if (/(?:fish_coin_game|fy\d*-fish-game|moyu-project\/(?:fish-pool|daily-welfare|fish-attract-new)|fleamarket:\/\/youkuplayer)/i.test(val)) {
          return true;
        }
      } else if (val && typeof val === "object" && hasDirectDeleteCardSignal(val, depth + 1)) {
        return true;
      }
    }
    return false;
  }

  function isPersonalPromoSection(section) {
    if (isPersonalDirectDeleteSection(section)) return true;
    const meta = readSectionMeta(section);
    if (isCorePersonalSection(meta)) return false;
    return isPromoSection(section);
  }

  function cleanSearchShadeResponse(object, cleanSearch) {
    if (!cleanSearch) return false;
    if (Object.prototype.hasOwnProperty.call(object, "data")) {
      delete object.data;
      return true;
    }
    return false;
  }

  function cleanSearchResponse(object, cleanSearch) {
    const data = object.data;
    if (!data || typeof data !== "object") return false;
    let didChange = false;

    // 搜索结果中的明确硬广常驻必删；分类筛选/行情/活动等非硬广运营卡随 CleanSearchPromos 开关控制
    const checker = cleanSearch ? isSearchPromoItem : isHardAdSection;
    didChange = filterArray(data, "resultList", (item) => !checker(item)) || didChange;
    didChange = filterArray(data, "sections", (item) => !checker(item)) || didChange;

    if (cleanSearch) {
      if (Object.prototype.hasOwnProperty.call(data, "resultPrefixBar")) {
        delete data.resultPrefixBar;
        didChange = true;
      }
      if (Array.isArray(data.topList) && data.topList.length > 0) {
        data.topList = [];
        didChange = true;
      }
    }

    return didChange;
  }

  function isSearchPromoItem(item) {
    if (isHardAdSection(item)) return true;
    const meta = readSectionMeta(item);
    return (
      /^idlefish_search_card_category_select(?:_single_column)?$/i.test(meta.template) ||
      /^idlefish_search_spu_market_/i.test(meta.template) ||
      /^(?:idlefish_search_business_activity|idle_search_result_new_redbag|idlefish_search_nps_card)$/i.test(meta.template)
    );
  }

  function cleanExtraResponse(object, target, cleanExtra) {
    const data = object.data;
    if (!data || typeof data !== "object") return false;
    let didChange = false;
    const checker = cleanExtra ? isPromoSection : isHardAdSection;

    if (
      /\/mtop\.taobao\.idle\.local\.(?:home|home\.feeds|home\.top)(?:\/|\?|$)/i.test(target) ||
      /\/mtop\.taobao\.idle\.home\.(?:nextnearby|myattention)(?:\/|\?|$)/i.test(target) ||
      /\/mtop\.taobao\.idle\.fun\.home\.feed\.list(?:\/|\?|$)/i.test(target) ||
      /\/mtop\.taobao\.idlehome\.follow\.recommend\.card\.get(?:\/|\?|$)/i.test(target)
    ) {
      didChange = filterArray(data, "sections", (s) => !checker(s)) || didChange;
      didChange = filterArray(data, "cardList", (s) => !checker(s)) || didChange;
      if (data.data && typeof data.data === "object") {
        didChange = filterArray(data.data, "sections", (s) => !checker(s)) || didChange;
        didChange = filterArray(data.data, "cardList", (s) => !checker(s)) || didChange;
      }
    }

    if (/\/mtop\.taobao\.idle\.local\.(?:flow\.plat\.section|near\.by\.corner\.info)(?:\/|\?|$)/i.test(target)) {
      const holder = data.data && typeof data.data === "object" ? data.data : data;
      didChange = filterArray(holder, "sections", (s) => !checker(s)) || didChange;
      if (cleanExtra) {
        didChange = filterArray(holder, "components", (component) => {
          const meta = readSectionMeta(component);
          return !/(?:activity|advert|promotion|marketing|fish_home_activity_enter)/i.test(
            `${meta.key} ${meta.template} ${meta.sectionCode}`
          );
        }) || didChange;
      }
    }

    if (
      cleanExtra &&
      /\/mtop\.taobao\.idle\.local\.nearby\.itemdetail\.enter(?:\/|\?|$)/i.test(target)
    ) {
      didChange = clearArrays(data, ["nearbyItemInfoList"]) || didChange;
      ["targetUrl", "name", "desc"].forEach((key) => {
        if (data[key]) {
          data[key] = "";
          didChange = true;
        }
      });
      if (data.trackParams && data.trackParams.itemIds) {
        data.trackParams.itemIds = "";
        didChange = true;
      }
    }

    if (
      /\/mtop\.taobao\.idle\.(?:item\.(?:recommend|elder\.recommend|wind\.recommend)\.list|minidetail\.(?:feeds|shopping\.guide\.feeds2)|home\.worthBuying\.similar\.recommend\.feeds)(?:\/|\?|$)/i.test(
        target
      )
    ) {
      if (cleanExtra) {
        if (Object.prototype.hasOwnProperty.call(object, "data")) {
          delete object.data;
          return true;
        }
      } else {
        ["cardList", "sections", "feeds", "items", "list"].forEach((key) => {
          didChange = filterArray(data, key, (item) => !isHardAdSection(item)) || didChange;
        });
      }
    }

    if (
      /\/mtop\.taobao\.idle\.(?:playboy\.recommend|item\.buy\.(?:feeds|tab))(?:\/|\?|$)/i.test(target)
    ) {
      if (cleanExtra) {
        Object.keys(object).forEach((key) => {
          delete object[key];
        });
        return true;
      } else {
        ["recommends", "items", "sections", "cardList", "feeds", "list", "resultList", "tabs"].forEach((key) => {
          didChange = filterArray(data, key, (item) => !isHardAdSection(item)) || didChange;
        });
      }
    }

    if (
      cleanExtra &&
      /\/mtop\.taobao\.(?:idlehome|idle\.fun)\.follow\.often\.visit(?:\/|\?|$)/i.test(target)
    ) {
      didChange = clearArrays(data, ["sections", "cardList", "list"]) || didChange;
    }

    if (/\/(?:mtop\.taobao\.(?:idle\.)?(?:fun\.)?)?follow(?:\.recommend)?\.feed\.list(?:\/|\?|$)/i.test(target)) {
      didChange = filterArray(data, "sections", (s) => !checker(s)) || didChange;
      if (cleanExtra && /recommend\.feed\.list(?:\/|\?|$)/i.test(target)) {
        if (Array.isArray(data.needDecryptKeys) && data.needDecryptKeys.length > 0) {
          data.needDecryptKeys = [];
          didChange = true;
        }
        if (Array.isArray(data.needDecryptKeysV2) && data.needDecryptKeysV2.length > 0) {
          data.needDecryptKeysV2 = [];
          didChange = true;
        }
        if (data.nextPage !== undefined && data.nextPage !== false) {
          data.nextPage = false;
          didChange = true;
        }
        if (data.fitRecommendAB !== undefined && data.fitRecommendAB !== true) {
          data.fitRecommendAB = true;
          didChange = true;
        }
      }
    }

    if (cleanExtra && /\/mtop\.taobao\.idlemessage\.session\.sync(?:\/|\?|$)/i.test(target)) {
      didChange = filterArray(data, "sessions", (session) => {
        return !(
          session &&
          session.session &&
          String(session.session.sessionType) === "25"
        );
      }) || didChange;
    }

    return didChange;
  }

  function filterArray(holder, key, keepFn) {
    if (!holder || typeof holder !== "object" || !Array.isArray(holder[key])) return false;
    const next = holder[key].filter(keepFn);
    if (next.length === holder[key].length) return false;
    holder[key] = next;
    return true;
  }

  function clearArrays(holder, keys) {
    if (!holder || typeof holder !== "object") return false;
    let didChange = false;
    keys.forEach((key) => {
      if (Array.isArray(holder[key]) && holder[key].length > 0) {
        holder[key] = [];
        didChange = true;
      }
    });
    return didChange;
  }

  function readSectionMeta(section) {
    if (!section || typeof section !== "object") {
      return { bizType: "", template: "", render: "", sectionCode: "", key: "" };
    }
    const data = section.data && typeof section.data === "object" ? section.data : section;
    return {
      bizType: String((data && data.bizType) || section.bizType || ""),
      template: String(
        (section.template && section.template.name) ||
        (data && data.template && data.template.name) ||
        ""
      ),
      render: String(
        section.render || (data && data.render) || ""
      ),
      sectionCode: String(
        section.sectionBizCode || (data && data.sectionBizCode) || ""
      ),
      key: String(
        section.key || section.componentKey || section.name ||
        (data && (data.key || data.componentKey || data.name)) || ""
      )
    };
  }

  function isHardAdSection(section) {
    if (!section || typeof section !== "object") return false;
    if (hasAdSignal(section, 0)) return true;

    const meta = readSectionMeta(section);
    if (/^(?:ad|ads|advert|advertise|advertisement)$/i.test(meta.bizType)) {
      return true;
    }
    if (/(?:fish_home_advertise_card|fish_local_advertise_card|detail_recommend_ad_card|advertise|ad_card)/i.test(meta.template)) {
      return true;
    }
    return /(?:advert)/i.test(meta.sectionCode);
  }

  function isPromoSection(section) {
    if (isHardAdSection(section)) return true;
    const meta = readSectionMeta(section);
    if (/^(?:homepage|promotion|marketing)$/i.test(meta.bizType)) {
      return true;
    }
    if (/(?:marketing|promotion|yunying|seafood_market|chat_room|wanjia|huiwan|recommend_card|game_banner)/i.test(meta.template)) {
      return true;
    }
    return /(?:promotion|marketing|recommend|wanjia|huiwan|invite|game_banner)/i.test(meta.sectionCode);
  }

  function hasAdSignal(value, depth) {
    if (!value || typeof value !== "object" || depth > 6) return false;
    if (Array.isArray(value)) {
      return value.some((item) => hasAdSignal(item, depth + 1));
    }

    const adKeys = /^(?:idle_ad_type|idle_ad_cid|idle_ad_args_keys|idle_ad_track|idleadstaskid|idle_ad_task_id|isalimamaad|ad_type|adtype|ad_id|adid|is_ad|isad|adinfo|ad_info|advertise|advertisement)$/i;
    const keys = Object.keys(value);
    for (let index = 0; index < keys.length; index += 1) {
      const key = keys[index];
      const lower = key.toLowerCase();
      const item = value[key];
      if (adKeys.test(lower) && hasValue(item)) return true;
      if (lower.indexOf("{{secret_") !== -1 && hasValue(item)) return true;
      if (hasAdSignal(item, depth + 1)) return true;
    }
    return false;
  }

  function hasValue(value) {
    return value !== undefined &&
      value !== null &&
      value !== "" &&
      value !== "null" &&
      value !== false &&
      value !== "false" &&
      value !== 0 &&
      value !== "0";
  }
})();
