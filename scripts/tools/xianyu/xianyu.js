/*
 * 闲鱼 · 全量净化脚本
 *
 * @Author: 奶思, TomCatXue
 * @Version: 2026-12-11.r1
 * @Updated: 2026-12-11 15:50
 *
 * 适配版本：闲鱼 7.29.50 (60796085)
 * 证据来源：闲鱼 7.29.50 IPA、145/146 两份 HAR、当前上游 XianYu.lpx / goofish.js
 *
 * Loon:
 * [Script]
 * response if ${url} ~= /^https:\/\/(?:g-)?acs\.m\.goofish\.com\/gw\/mtop\.taobao\.idlehome\.home\.nextfresh\//i then script("xianyu.js", {${HideHomeTabs}, ${CleanHomeFeed}, ${CleanPersonalPage}, ${CleanExtraPromos}}) with requires_body=true
 *
 * Surge:
 * [Script]
 * xianyu = type=http-response,pattern=^https:\/\/(?:g-)?acs\.m\.goofish\.com\/gw\/mtop\.taobao\.idlehome\.home\.nextfresh\/, requires-body=1, max-size=0, script-path=xianyu.js, argument=[{HideHomeTabs},{CleanHomeFeed},{CleanPersonalPage},{CleanExtraPromos}]
 *
 * Quantumult X:
 * [rewrite_local]
 * ^https:\/\/(?:g-)?acs\.m\.goofish\.com\/gw\/mtop\.taobao\.idlehome\.home\.nextfresh\/ url script-response-body xianyu.js
 * [mitm]
 * hostname = acs.m.goofish.com, g-acs.m.goofish.com
 *
 * Stash:
 * [Script]
 * xianyu = type=http-response,pattern=^https:\/\/(?:g-)?acs\.m\.goofish\.com\/gw\/mtop\.taobao\.idlehome\.home\.nextfresh\/, requires-body=true, max-size=0, script-path=xianyu.js, argument=[{HideHomeTabs},{CleanHomeFeed},{CleanPersonalPage},{CleanExtraPromos}]
 */
(function () {
  "use strict";

  const SCRIPT_VERSION = "2026-12-11.r1";
  const DEFAULTS = {
    HideHomeTabs: true,
    CleanHomeFeed: true,
    CleanPersonalPage: true,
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
  } else if (isPersonalPage(url)) {
    changed = cleanPersonalResponse(root, cleanPersonalPage, cleanExtraPromos) || changed;
  } else if (isSearchResponse(url)) {
    changed = cleanSearchResponse(root, cleanExtraPromos) || changed;
  } else if (cleanExtraPromos) {
    changed = cleanExtraResponse(root, url) || changed;
  }

  if (!changed) {
    $done({});
    return;
  }

  const headers = stripEncodingHeaders($response.headers);
  const result = { body: JSON.stringify(root) };
  if (Object.keys(headers).length > 0) result.headers = headers;
  console.log(`${"[XianYu]"} ${SCRIPT_VERSION} cleaned ${url.split("?")[0]}`);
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
    return /\/mtop\.taobao\.idlehome\.home\.nextfresh(?:\/|$)/i.test(target);
  }

  function isHomeTabList(target) {
    return /\/mtop\.taobao\.idlehome\.home\.(?:circle\.list|tabentry)(?:\/|$)/i.test(target);
  }

  function isPersonalPage(target) {
    return /\/mtop\.idle\.user\.page\.my\.adapter(?:\/|$)/i.test(target);
  }

  function isSearchResponse(target) {
    return /\/mtop\.taobao\.idlemtopsearch\.search(?:\/|$)/i.test(target) &&
      !/\/mtop\.taobao\.idlemtopsearch\.search\.shade(?:\/|$)/i.test(target);
  }

  function cleanHomeFeedResponse(object, hideTabs, cleanFeed) {
    const data = object.data;
    if (!data || typeof data !== "object") return false;
    let didChange = false;

    if (cleanFeed && Array.isArray(data.sections)) {
      const next = data.sections.filter((section) => !isAdSection(section));
      if (next.length !== data.sections.length) {
        data.sections = next;
        didChange = true;
      }
    }

    if (cleanFeed && Array.isArray(data.sections)) {
      const next = data.sections.filter((section) => !isLegacyHomeFeedAd(section));
      if (next.length !== data.sections.length) {
        data.sections = next;
        didChange = true;
      }
    }

    if (cleanFeed) {
      if (Object.prototype.hasOwnProperty.call(data, "widgetReturnDO")) {
        const widgetReturnDO = data.widgetReturnDO;
        if (!widgetReturnDO || typeof widgetReturnDO !== "object") {
          delete data.widgetReturnDO;
          didChange = true;
        } else {
          const widget = widgetReturnDO.widgets && widgetReturnDO.widgets[0];
          const channels = widget && widget.widgetDO && widget.widgetDO.channelDOList;
          if (Array.isArray(channels) && channels.length > 0) {
            const favorites = ["分类", "手机数码", "上门回收", "闲鱼鱼市", "闲鱼鉴别"];
            const next = channels.filter((item) => favorites.indexOf(String(item && item.title)) !== -1);
            next.sort((left, right) => favorites.indexOf(String(left && left.title)) - favorites.indexOf(String(right && right.title)));
            if (next.length !== channels.length) {
              widget.widgetDO.channelDOList = next;
              didChange = true;
            }
          }
        }
      }
      if (Object.prototype.hasOwnProperty.call(data, "bannerReturnDO")) {
        delete data.bannerReturnDO;
        didChange = true;
      }
    }

    if (hideTabs && Array.isArray(data.homeTopList)) {
      if (data.homeTopList.length > 0) {
        data.homeTopList = [];
        didChange = true;
      }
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
      next.forEach((item) => {
        if (item && typeof item === "object") {
          if (item.showType !== undefined) item.showType = "text";
          if (item.showInfo && typeof item.showInfo === "object" && item.showInfo.titleImage !== undefined) {
            delete item.showInfo.titleImage;
          }
        }
      });
      if (next.length !== data.circleList.length) {
        data.circleList = next;
        didChange = true;
      } else if (JSON.stringify(next) !== JSON.stringify(data.circleList)) {
        data.circleList = next;
        didChange = true;
      }
    }

    if (Array.isArray(data.headList)) {
      const next = data.headList.filter(isMainHead);
      if (next.length !== data.headList.length) {
        data.headList = next;
        didChange = true;
      }
    }

    if (data.next && Array.isArray(data.next.headList)) {
      const next = data.next.headList.filter(isMainHead);
      if (next.length !== data.next.headList.length) {
        data.next.headList = next;
        didChange = true;
      }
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

  function cleanPersonalResponse(object, cleanPage, cleanExtra) {
    if (!cleanPage || !object.data || typeof object.data !== "object") return false;
    const data = object.data;
    const container = data.container && typeof data.container === "object"
      ? data.container
      : null;
    let didChange = false;

    if (container) {
      if (Array.isArray(container.sections)) {
        const next = container.sections.filter((section) => !isAdSection(section));
        if (next.length !== container.sections.length) {
          container.sections = next;
          didChange = true;
        }
      }
      if (Array.isArray(container.extSections)) {
        const next = container.extSections.filter((section) => !isAdSection(section));
        if (next.length !== container.extSections.length) {
          container.extSections = next;
          didChange = true;
        }
      }
    }

    if (Array.isArray(data.extSections)) {
      const next = data.extSections.filter((section) => !isAdSection(section));
      if (next.length !== data.extSections.length) {
        data.extSections = next;
        didChange = true;
      }
    }

    if (cleanExtra && Array.isArray(data.ability)) {
      if (data.ability.length > 0) {
        data.ability = [];
        didChange = true;
      }
    }

    if (Array.isArray(container && container.sections)) {
      const next = container.sections.filter((section) => !isLegacyPersonalSection(section));
      if (next.length !== container.sections.length) {
        container.sections = next;
        didChange = true;
      }
    }

    if (cleanExtra && container) {
      didChange = removeLoanTool(container.sections) || didChange;
      didChange = removeLoanTool(container.extSections) || didChange;
      didChange = removeNamedToolCards(container.sections) || didChange;
      didChange = removeNamedToolCards(container.extSections) || didChange;
    }
    if (cleanExtra) {
      didChange = removeLoanTool(data.extSections) || didChange;
      didChange = removeNamedToolCards(data.extSections) || didChange;
    }

    return didChange;
  }

  function cleanSearchResponse(object, cleanExtra) {
    if (!cleanExtra || !object.data || typeof object.data !== "object") return false;
    const data = object.data;
    let didChange = false;

    if (Array.isArray(data.resultList)) {
      const next = data.resultList.filter((item) => !isSearchAd(item));
      if (next.length !== data.resultList.length) {
        data.resultList = next;
        didChange = true;
      }
    }

    if (Object.prototype.hasOwnProperty.call(data, "resultPrefixBar")) {
      delete data.resultPrefixBar;
      didChange = true;
    }

    if (Array.isArray(data.topList)) {
      if (data.topList.length > 0) {
        data.topList = [];
        didChange = true;
      }
    }

    return didChange;
  }

  function isSearchAd(item) {
    if (!item || typeof item !== "object") return false;
    if (isAdSection(item)) return true;
    const data = item.data && typeof item.data === "object" ? item.data : {};
    const template = String(
      (data.template && data.template.name) ||
      (item.template && item.template.name) ||
      ""
    );
    return (
      template === "idlefish_search_card_category_select" ||
      template === "idlefish_search_spu_market_publish" ||
      template === "idlefish_seafood_vote"
    );
  }

  function isLegacyHomeFeedAd(section) {
    const template = String(
      (section && section.template && section.template.name) ||
      ""
    );
    return /^(?:fish_home_advertise_card_d4|fish_home_content_card|fish_home_feeds_commodity_card_2|fish_home_feeds_pager_banner|fish_home_advertise_card_d4_clue|fish_home_advertise_card_d4_np_2026|fish_home_advertise_card_r3_2026)$/i.test(template);
  }

  function isLegacyPersonalSection(section) {
    const template = String(
      (section && section.template && section.template.name) ||
      ""
    );
    return /^(?:my_fy25_slider|xianyu_home_fish_my_banner_card_2023|my_fy25_community)$/i.test(template);
  }

  function removeLoanTool(sections) {
    if (!Array.isArray(sections)) return false;
    let changed = false;
    sections.forEach((section) => {
      const template = String(
        (section && section.template && section.template.name) ||
        (section && section.data && section.data.template && section.data.template.name) ||
        ""
      );
      if (!/^my_fy25_tools$/i.test(template)) return;
      const tools = section && section.item && section.item.tool &&
        section.item.tool.exContent && section.item.tool.exContent.tools;
      if (!Array.isArray(tools)) return;
      tools.forEach((group) => {
        if (!Array.isArray(group)) return;
        const next = group.filter((tool) => {
          const toolId = String(
            (tool && tool.exContent && tool.exContent.toolId) ||
            (tool && tool.toolId) ||
            ""
          );
          return toolId !== "14";
        });
        if (next.length !== group.length) {
          group.splice(0, group.length, ...next);
          changed = true;
        }
      });
    });
    return changed;
  }

  function removeNamedToolCards(sections) {
    if (!Array.isArray(sections)) return false;
    let changed = false;
    sections.forEach((section) => {
      const sectionCode = String(
        (section && section.sectionBizCode) ||
        (section && section.data && section.data.sectionBizCode) ||
        ""
      );
      const template = String(
        (section && section.template && section.template.name) ||
        (section && section.data && section.data.template && section.data.template.name) ||
        ""
      );
      if (!/^fish_my_tools_card$/i.test(sectionCode) && !/^fish_my_tools_card$/i.test(template)) return;
      const tools = section && section.item;
      if (!tools || typeof tools !== "object") return;
      Object.keys(tools).forEach((key) => {
        const tool = tools[key];
        if (!tool || typeof tool !== "object") return;
        const title = String(
          (tool.exContent && tool.exContent.title) ||
          tool.title ||
          tool.name ||
          ""
        );
        if (/^(?:现金签到|邀好友赚钱)$/.test(title)) {
          delete tools[key];
          changed = true;
        }
      });
    });
    return changed;
  }

  function cleanExtraResponse(object, target) {
    const data = object.data;
    if (!data || typeof data !== "object") return false;
    let didChange = false;

    if (
      /\/mtop\.taobao\.idle\.local\.(?:home|home\.feeds|home\.top)(?:\/|$)/i.test(target) ||
      /\/mtop\.taobao\.idle\.home\.nextnearby(?:\/|$)/i.test(target)
    ) {
      didChange = cleanSectionArrays(data) || didChange;
      if (data.data && typeof data.data === "object") {
        didChange = cleanSectionArrays(data.data) || didChange;
      }
    }

    if (/\/mtop\.taobao\.idle\.local\.flow\.plat\.section(?:\/|$)/i.test(target)) {
      const holder = data.data && typeof data.data === "object" ? data.data : data;
      if (Array.isArray(holder.components)) {
        const next = holder.components.filter((component) => {
          const key = String(
            (component && (component.key || component.componentKey || component.name)) || ""
          );
          return !/(?:activity|advert|promotion|marketing|fish_home_activity_enter)/i.test(key);
        });
        if (next.length !== holder.components.length) {
          holder.components = next;
          didChange = true;
        }
      }
    }

    if (/\/mtop\.taobao\.idle\.local\.nearby\.itemdetail\.enter(?:\/|$)/i.test(target)) {
      if (Array.isArray(data.nearbyItemInfoList)) {
        if (data.nearbyItemInfoList.length > 0) {
          data.nearbyItemInfoList = [];
          didChange = true;
        }
      }
      if (data.targetUrl) {
        data.targetUrl = "";
        didChange = true;
      }
      if (data.name) {
        data.name = "";
        didChange = true;
      }
      if (data.desc) {
        data.desc = "";
        didChange = true;
      }
      if (data.trackParams && data.trackParams.itemIds) {
        data.trackParams.itemIds = "";
        didChange = true;
      }
    }

    if (/\/mtop\.taobao\.idle\.item\.recommend\.list(?:\/|$)/i.test(target)) {
      if (Array.isArray(data.cardList)) {
        if (data.cardList.length > 0) {
          data.cardList = [];
          didChange = true;
        }
      }
    }

    if (/\/mtop\.taobao\.idle\.playboy\.recommend(?:\/|$)/i.test(target)) {
      if (Array.isArray(data.recommends)) {
        data.recommends = [];
        didChange = true;
      }
      if (Array.isArray(data.items)) {
        data.items = [];
        didChange = true;
      }
      if (data.next !== undefined) {
        data.next = false;
        didChange = true;
      }
    }

    if (/\/mtop\.taobao\.idle\.fun\.follow\.often\.visit(?:\/|$)/i.test(target)) {
      if (Array.isArray(data.sections)) {
        if (data.sections.length > 0) {
          data.sections = [];
          didChange = true;
        }
      }
    }

    if (
      /\/mtop\.taobao\.idle\.fun\.follow\.feed\.list(?:\/|$)/i.test(target) ||
      /\/follow\.recommend\.feed\.list(?:\/|$)/i.test(target)
    ) {
      didChange = cleanSectionArrays(data) || didChange;
      if (/\/follow\.recommend\.feed\.list(?:\/|$)/i.test(target)) {
        if (Array.isArray(data.needDecryptKeys)) {
          data.needDecryptKeys = [];
          didChange = true;
        }
        if (data.nextPage !== undefined) {
          data.nextPage = false;
          didChange = true;
        }
        if (data.fitRecommendAB !== undefined) {
          data.fitRecommendAB = true;
          didChange = true;
        }
      }
    }

    if (/\/mtop\.taobao\.idle\.home\.whale\.modulet(?:\/|$)/i.test(target)) {
      if (
        data.container &&
        typeof data.container === "object" &&
        Array.isArray(data.container.sections)
      ) {
        if (data.container.sections.length > 0) {
          data.container.sections = [];
          didChange = true;
        }
      }
    }

    if (/\/mtop\.taobao\.idlemessage\.session\.sync(?:\/|$)/i.test(target)) {
      if (Array.isArray(data.sessions)) {
        const next = data.sessions.filter((session) => {
          return !(
            session &&
            session.session &&
            String(session.session.sessionType) === "25"
          );
        });
        if (next.length !== data.sessions.length) {
          data.sessions = next;
          didChange = true;
        }
      }
    }

    return didChange;
  }

  function cleanSectionArrays(holder) {
    if (!holder || typeof holder !== "object") return false;
    if (!Array.isArray(holder.sections)) return false;
    const next = holder.sections.filter((section) => !isAdSection(section));
    if (next.length === holder.sections.length) return false;
    holder.sections = next;
    return true;
  }

  function isAdSection(section) {
    if (!section || typeof section !== "object") return false;
    if (hasAdSignal(section, 0)) return true;

    const data = section.data && typeof section.data === "object"
      ? section.data
      : section;
    const bizType = String(
      (data && data.bizType) || section.bizType || ""
    );
    if (/^(?:ad|ads|advert|advertise|advertisement|homepage|promotion|marketing)$/i.test(bizType)) {
      return true;
    }

    const template = String(
      (section.template && section.template.name) ||
      (data && data.template && data.template.name) ||
      ""
    );
    if (/(?:advertise|ad_card|marketing|promotion|yunying|seafood_market|chat_room|wanjia|huiwan|recommend_card|game_banner)/i.test(template)) {
      return true;
    }
    if (/^(?:my_fy26_recycle|my_fy26_community)$/i.test(template)) {
      return true;
    }

    const sectionCode = String(
      (section.sectionBizCode) ||
      (data && data.sectionBizCode) ||
      ""
    );
    if (/^(?:recycle202511|card2025|fish_my_player_card)$/i.test(sectionCode)) {
      return true;
    }
    return /(?:advert|promotion|marketing|recommend|wanjia|huiwan|invite|game_banner)/i.test(sectionCode);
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
