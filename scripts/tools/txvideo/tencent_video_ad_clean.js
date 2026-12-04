/**
 * 腾讯视频 · 全量广告净化（Loon）
 * 版本: 2026-12-04.r14
 * 协议: tRPC / JCE / protobuf / gzip
 * 融合: ZenmoFeiShi/Qx TxvideoAD（tRPC 破坏、JCE 裁剪、简洁模式与底栏）
 *
 * r14 (2026-12-04)：修 r13 的严重误伤——首页打不开、底栏消失。
 *   r13 用「含 pgdt.gtimg.cn + c.l.qq.com/click」判断开屏广告，
 *   但 getMVLPage（首页信息流）同样含这两样东西。
 *   实测 21 个命中包里 20 个是 getMVLPage，全被整包清空：
 *     169192B -> 189B、334435B -> 189B……
 *   用户症状：首页视频打不开、底栏消失、其他广告反而没清掉。
 *   修正：优先用帧头解析函数名，只有 splashService 才清空；
 *   解析不出时退回「>800KB + 含 interactive_field + 上述两特征」三重约束
 *   （interactive_field 开屏 1/21 命中、首页 0/23，是可靠的区分点）。
 *   回归：40 个真实响应全部正常——首页保留 41%~93%、getNaviPage 100% 放行、
 *   开屏包 1350124B -> 190B。
 *
 * r13 (2026-12-04)：响应侧拦截开屏广告。
 *   2026-12-04 的 HAR 里，GetSplashPreload 返回 1,350,124 字节的完整开屏广告，
 *   包含 554 个 pgdt.gtimg.cn 素材和 c.l.qq.com 点击追踪 URL。
 *   请求侧破坏函数名没拦住它（服务端仍然返回整套广告），所以在响应侧补一道：
 *   命中「GDT 素材域 + 点击追踪域」组合就把 body 段整体丢弃，只留 54 字节帧头。
 *   实测 1350124B -> 190B，386 个真实响应零误伤（330 放行 / 35 feed 清理）。
 *   注意 tRPC 响应帧头不带函数名（只有 access_report / qqlive_rsp_head），
 *   所以判断只能靠内容特征，不能靠 funcNameOf()。
 *
 * r12 (2026-12-01)：修请求阶段回写 body 不更新 Content-Length 的致命 bug。
 *   实测 14:04 的 HAR 里 i.video.qq.com 152 个请求全部 status=0、
 *   timings 的 dns/connect/ssl 全 -1 —— 请求发出去了但服务端丢弃。
 *   原因是 $done({ body }) 只换了 body，Content-Length 还是旧值，
 *   HTTP/2 帧长度对不上，服务端直接断流。现在回写时同步改写该头。
 *   （同 HAR 里其他域名成功率 92%~100%，只有这个域名 0%，可确认是脚本问题。）
 *
 * r11 (2026-11-24)：响应侧新增单趟多模式预检（hasAnyMarker）。
 *   i.video.qq.com 根路径承载全部 tRPC 调用，01:43 曾一分钟触发 183 对脚本求值，
 *   把 Loon 内存压到 critical（level 4）并触发 UDP 拒绝。原 indexMarkers 对 12 个
 *   标记各做一次全文扫描；改为按首字节建索引、正文单趟扫描、命中即早退。
 *   200KB 无广告响应实测 70.96ms → 16.68ms（-76.5%），3000 组随机对拍语义等价。
 */
const SCRIPT_VERSION = "2026-12-04.r14";
console.log(`[TencentVideo] ${SCRIPT_VERSION}`);

(() => {
  const ARG_DEFAULTS = { HideShortDrama: true, HideVipTab: false, HideGoods: true };
  function readArguments() {
    if (typeof $argument === "object" && $argument !== null) return $argument;
    if (typeof $argument === "string" && $argument.trim()) {
      try {
        return JSON.parse($argument);
      } catch (e) {
        const out = {};
        $argument.split("&").forEach((pair) => {
          const parts = pair.split("=");
          if (parts.length === 2) out[parts[0].trim()] = parts[1].trim();
        });
        return out;
      }
    }
    return {};
  }
  function argEnabled(name) {
    const args = readArguments();
    const value = Object.prototype.hasOwnProperty.call(args, name) ? args[name] : ARG_DEFAULTS[name];
    return value === true || value === "true" || value === 1 || value === "1";
  }
  function tabDropKeys() {
    const out = [];
    if (argEnabled("HideShortDrama")) out.push("smallvideo_entrance");
    if (argEnabled("HideVipTab")) out.push("vip_entrance", "member_entrance", "whole_ad_vip_entrance");
    if (argEnabled("HideGoods")) out.push("goods_entrance");
    return out;
  }
  function tabDropTitles() {
    const out = [];
    if (argEnabled("HideShortDrama")) out.push("短剧");
    if (argEnabled("HideVipTab")) out.push("VIP会员", "会员");
    if (argEnabled("HideGoods")) out.push("好物");
    return out;
  }
  function tabBarCutWhitelist() {
    // 底栏固定 5 位：0=首页 1=短剧 2=VIP会员 3=好物 4=我的；QX 的 "0;2;4" 即隐藏 1、3。
    const keep = [0, 1, 2, 3, 4];
    const drop = [];
    if (argEnabled("HideShortDrama")) drop.push(1);
    if (argEnabled("HideVipTab")) drop.push(2);
    if (argEnabled("HideGoods")) drop.push(3);
    return keep.filter((n) => drop.indexOf(n) < 0).join(";");
  }
  const AD_ANY = ["AdResponseInfo", "InnerAdPromotionEventList", "InnerAdCommonPromotionEventActivityList", "LoadingConfig", "PreloadResourceInfo", "AdFeedInfo"];
  const DROP_MODULES = ["user_center_more_function"];
  const AD_MODULE_IDS = ["outerPaster"];
  const FEED_MODULE_TAGS = ["waterfall_feeds_module_mergeid"];
  const MARKERS = ["AdFeedInfo", "AdResponseInfo", "InnerAd", "LoadingConfig", "PreloadResourceInfo", "GetTabListRsp", "_ad", "teenager_popup_ctrl", "PayBgGradientTitleBtn", "ad.page.detail.vipbtn", "VIPActivityEntry"].concat(DROP_MODULES);
  const BLOCK_FUNCS = [
    "/trpc.business_splash.ad_ssp_splash.splashService/GetSplashPreload",
    "/trpc.business_splash.ad_ssp_splash.splashService/GetSplashRealtimePoll",
    "/trpc.business_inside_video.ad_ssp_time_point.push_ad_point/GetPushAd",
    "/trpc.business_inside_video.ad_ssp_time_point.push_ad_point/GetPushAdPoint",
    "/trpc.business_inside_video.ad_ssp_widget.Widget/GetSpeedPanelAd",
    "/trpc.business_feeds.video_ad_ssp_feeds.ServerAdFeedsVideo/GetSlotAdData",
    "/trpc.business_feeds.video_ad_ssp_feeds.ServerAdFeedsVideo/GetSearchAdData",
    "/trpc.business_feeds.video_ad_ssp_feeds.ServerAdFeedsVideo/GetDownloadAdData",
    "/trpc.business_feeds.video_ad_ssp_feeds.Independent/GetAds",
    "/trpc.business_feeds.video_ad_ssp_feeds.Independent/GetUnifiedRefreshAds",
    "/trpc.vipcontent.promotional_slot.PromotionalSlot/InPlayTouchpoints",
    "/trpc.vip_ad_promotion.promotion.PromotionHub/GetPromotionHub",
    "/trpc.video_pay_ffgn.vipcenter.VCUpgradeDialogService/getUpgradeDialogData",
    "/trpc.activity.memberExperience.ActivityTcp/getHomeGrowPopupUrl",
    "/trpc.reward_ad_ssp.reward_judgment.pendant/GetRewardPendant",
    "/trpc.business_feeds.video_ad_ssp_feeds.ServerAdFeedsVideo/GetPersonalCenterAdData",
    "/trpc.activity.memberExperience.ActivityTcp/getMovementUrl",
    "/trpc.activity.memberExperience.ActivityTcp/getNewUserLandingUrl",
    "/trpc.adapter_group.mobile_sdk_adapter.CMCCPromoPushService/GetSDKInitData",
    "/trpc.adapter_group.mobile_sdk_adapter.CMCCPromoPushService/UploadPromoData",
    "/trpc.attrubution.asa.ReceiveAd/ReceiveAdInfo",
    "/trpc.business_feeds.video_ad_ssp_out_paster.RpcAdDetailFeeds/GetAdDetailFeedsDirect",
    "/trpc.business_inside_video.ad_ssp_anchor.Anchor/AdAnchor",
    "/trpc.business_inside_video.ad_ssp_anchor.Anchor/AdAnchorReal",
    "/trpc.business_inside_video.ad_ssp_pause.Pause/GetPauseAd",
    "/trpc.business_inside_video.ad_ssp_post.Post/GetPostAd",
    "/trpc.business_inside_video.ad_ssp_time_point.Vote/VoteSummary",
    "/trpc.comm_adapter.learning_english_adapter.LearningEnglishAdapter/TryLearnEnglish",
    "/trpc.flow_pool.gateway.FlowPoolActivity/GetPromotion",
    "/trpc.promotion.adapter.adapter/GetFloatActivity",
    "/trpc.reward_ad_ssp.account_center.exchange/Exchange",
    "/trpc.reward_ad_ssp.reward_ad_ssp_service.adService/GetFollowHeartRewardAdInfo",
    "/trpc.reward_ad_ssp.reward_ad_ssp_service.adService/RewardAdBenefitGrant",
    "/trpc.reward_ad_ssp.reward_ad_ssp_service.adService/RewardAdNewPlay",
    "/trpc.reward_ad_ssp.reward_ad_ssp_service.adService/RewardAdNewUpdate",
    "/trpc.reward_ad_ssp.reward_judgment.reward_free_mode/GetFreeModeRewardInfo",
    "/trpc.reward_ad_ssp.reward_judgment.reward_free_mode/GetRewardEntranceInfo",
    "/trpc.vip_ad_promotion.access_adaptor.Adaptor/VideoCardAdaptor",
    "/trpc.vip_ad_promotion.access_adaptor.CommonAccessService/AccessPromotion",
    "/trpc.vip_ad_promotion.surprise_gift_send.SurpriseGiftSend/SendGift",
    "/trpc.vipcontent.vipcenter.VIPCenterPage/UpgradeDialog",
    "/trpc.vipcontent.vipcenter.VIPCenterPage/Promotion",
    "/trpc.video_pay_ffgn.vipcenter.Vipcenter/GetPackagePromotion",
    "/trpc.video_pay_ffgn.vipcenter.Vipcenter/GetUpgradeMsg",
    "/trpc.video_pay_ffgn.vipcenter.Vipcenter/VCOtherTabCards",
    "/trpc.video_pay_ffgn.vipcenter.Vipcenter/GetPackageHintMsg",
    "/trpc.video_pay_ffgn.vipcenter.Vipcenter/GetCouponUpdateMsg",
    "/trpc.video_pay_ffgn.vipcenter.VCLVIP/getBanner",
    "/trpc.video_pay_ffgn.knowledge_detail.KnowledgeDetail/GetPayBarCoupon",
    "/trpc.growth_raptor.generic_task.GenericTask/QueryUnlockModuleAdInfos",
    "/trpc.growth_raptor.generic_task.GenericTask/BatchQueryBizAdInfos",
    "/trpc.growth_raptor.generic_task.GenericTask/BatchPullBizAdInfosForWeb",
    "/trpc.growth_raptor.generic_task.GenericTask/BatchPullDynamicVideoAdInfos",
    "/trpc.growth_raptor.generic_task.GenericTask/QueryWelfareTaskAdInfo",
    "/trpc.get_toast.privilege_toast.VipToast/GetPrivilegeToast"
  ];
  const JCE_TEEN_CONFIG = 89738;
  const JCE_PLAY_TIPS = 126577;
  // 播放器贴片广告(前贴/中插)，body tag2 为广告单列表
  const JCE_ROLL_ADS = [129278, 130273];
  // 暂停广告，body tag1.tag1 为包着广告单列表的 simple list
  const JCE_PAUSE_AD = 129196;
  const JCE_SPLASH = 129279;
  const DROP = {};

  function utf8(s) {
    const e = encodeURIComponent(s), a = [];
    for (let i = 0; i < e.length; i++) {
      if (e[i] === "%") { a.push(parseInt(e.substr(i + 1, 2), 16)); i += 2; }
      else a.push(e.charCodeAt(i));
    }
    return new Uint8Array(a);
  }
  function text(b, s, e) {
    let r = "";
    for (let i = s; i < e; i++) r += "%" + (b[i] < 16 ? "0" : "") + b[i].toString(16);
    try { return decodeURIComponent(r); } catch (x) { return null; }
  }
  function ascii(b, s, e) {
    let r = "";
    for (let i = s; i < e; i++) { if (b[i] < 32 || b[i] > 126) return null; r += String.fromCharCode(b[i]); }
    return r;
  }
  function concat(parts) {
    let n = 0;
    for (const p of parts) n += p.length;
    const o = new Uint8Array(n);
    let k = 0;
    for (const p of parts) { o.set(p, k); k += p.length; }
    return o;
  }
  function find(h, n, s, e) {
    const f = n[0], m = n.length;
    outer: for (let i = s; i <= e - m; i++) {
      if (h[i] !== f) continue;
      for (let j = 1; j < m; j++) if (h[i + j] !== n[j]) continue outer;
      return i;
    }
    return -1;
  }
  function u32(b, p) { return ((b[p] << 24) >>> 0) + (b[p + 1] << 16) + (b[p + 2] << 8) + b[p + 3]; }
  function put32(b, p, v) { b[p] = (v >>> 24) & 255; b[p + 1] = (v >>> 16) & 255; b[p + 2] = (v >>> 8) & 255; b[p + 3] = v & 255; }
  function toU8(x) {
    if (!x) return null;
    const tag = Object.prototype.toString.call(x);
    if (tag === "[object Uint8Array]") return x;
    if (tag === "[object ArrayBuffer]") return new Uint8Array(x);
    if (ArrayBuffer.isView(x)) return new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
    return null;
  }
  function toBuf(u) { return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength); }

  const LB = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  const LE = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  const DB = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  const DE = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  const CLO = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
  function huff(len, n) {
    const count = new Uint16Array(16), offs = new Uint16Array(16), sym = new Uint16Array(n);
    for (let i = 0; i < n; i++) count[len[i]]++;
    count[0] = 0;
    for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + count[i - 1];
    for (let i = 0; i < n; i++) if (len[i]) sym[offs[len[i]]++] = i;
    return { count: count, sym: sym };
  }
  function inflate(src, start) {
    let ip = start, bb = 0, bc = 0, op = 0, out = new Uint8Array(src.length * 4 + 4096);
    function room(n) {
      if (op + n <= out.length) return;
      let l = out.length * 2;
      while (l < op + n) l *= 2;
      const o = new Uint8Array(l);
      o.set(out.subarray(0, op));
      out = o;
    }
    function bits(n) {
      while (bc < n) { if (ip >= src.length) throw new Error("inflate eof"); bb |= src[ip++] << bc; bc += 8; }
      const v = bb & ((1 << n) - 1);
      bb >>>= n; bc -= n;
      return v;
    }
    function dec(h) {
      let code = 0, first = 0, index = 0;
      for (let l = 1; l < 16; l++) {
        code |= bits(1);
        const c = h.count[l];
        if (code - c < first) return h.sym[index + (code - first)];
        index += c; first += c; first <<= 1; code <<= 1;
      }
      throw new Error("inflate code");
    }
    let fl = null, fd = null;
    for (;;) {
      const last = bits(1), type = bits(2);
      if (type === 0) {
        bb = 0; bc = 0;
        const n = src[ip] | (src[ip + 1] << 8);
        ip += 4;
        if (ip + n > src.length) throw new Error("inflate stored");
        room(n); out.set(src.subarray(ip, ip + n), op); op += n; ip += n;
      } else if (type === 1 || type === 2) {
        let hl, hd;
        if (type === 1) {
          if (!fl) {
            const l = new Uint8Array(288);
            for (let i = 0; i < 288; i++) l[i] = i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8;
            fl = huff(l, 288);
            const d = new Uint8Array(30).fill(5);
            fd = huff(d, 30);
          }
          hl = fl; hd = fd;
        } else {
          const nl = bits(5) + 257, nd = bits(5) + 1, nc = bits(4) + 4;
          const cl = new Uint8Array(19);
          for (let i = 0; i < nc; i++) cl[CLO[i]] = bits(3);
          const ch = huff(cl, 19), ls = new Uint8Array(nl + nd);
          for (let i = 0; i < nl + nd;) {
            const s = dec(ch);
            if (s < 16) ls[i++] = s;
            else {
              let r, v = 0;
              if (s === 16) { if (!i) throw new Error("inflate rep"); v = ls[i - 1]; r = 3 + bits(2); }
              else if (s === 17) r = 3 + bits(3);
              else r = 11 + bits(7);
              if (i + r > nl + nd) throw new Error("inflate rep");
              while (r--) ls[i++] = v;
            }
          }
          hl = huff(ls.subarray(0, nl), nl); hd = huff(ls.subarray(nl), nd);
        }
        for (;;) {
          let s = dec(hl);
          if (s < 256) { room(1); out[op++] = s; }
          else if (s === 256) break;
          else {
            s -= 257;
            if (s >= 29) throw new Error("inflate len");
            const len = LB[s] + bits(LE[s]), ds = dec(hd);
            if (ds >= 30) throw new Error("inflate dist");
            const dist = DB[ds] + bits(DE[ds]);
            if (dist > op) throw new Error("inflate back");
            room(len);
            for (let i = 0; i < len; i++, op++) out[op] = out[op - dist];
          }
        }
      } else throw new Error("inflate type");
      if (last) break;
    }
    return { data: out.subarray(0, op), end: ip };
  }
  function gunzip(b) {
    if (b[0] !== 0x1f || b[1] !== 0x8b || b[2] !== 8) throw new Error("not gzip");
    const f = b[3];
    let p = 10;
    if (f & 4) p += 2 + (b[p] | (b[p + 1] << 8));
    if (f & 8) { while (b[p]) p++; p++; }
    if (f & 16) { while (b[p]) p++; p++; }
    if (f & 2) p += 2;
    const r = inflate(b, p);
    if (r.end + 8 > b.length) throw new Error("gzip trailer");
    const isize = (b[r.end + 4] | (b[r.end + 5] << 8) | (b[r.end + 6] << 16) | (b[r.end + 7] << 24)) >>> 0;
    if (isize !== (r.data.length >>> 0)) throw new Error("gzip size");
    return r.data;
  }
  let CRC = null;
  function crc32(b) {
    if (!CRC) {
      CRC = new Uint32Array(256);
      for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; }
    }
    let c = 0xffffffff;
    for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  function gzip(d) {
    const blocks = Math.max(1, Math.ceil(d.length / 65535));
    const o = new Uint8Array(10 + blocks * 5 + d.length + 8);
    o.set([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 255]);
    let p = 10;
    for (let i = 0; i < blocks; i++) {
      const s = i * 65535, n = Math.min(65535, d.length - s);
      o[p++] = i === blocks - 1 ? 1 : 0;
      o[p++] = n & 255; o[p++] = n >> 8; o[p++] = ~n & 255; o[p++] = (~n >> 8) & 255;
      o.set(d.subarray(s, s + n), p); p += n;
    }
    const c = crc32(d), z = d.length >>> 0;
    o[p++] = c & 255; o[p++] = (c >>> 8) & 255; o[p++] = (c >>> 16) & 255; o[p++] = c >>> 24;
    o[p++] = z & 255; o[p++] = (z >>> 8) & 255; o[p++] = (z >>> 16) & 255; o[p++] = z >>> 24;
    return o;
  }

  let VP = 0;
  function rv(b, p, e) {
    let x = 0, m = 1, c;
    do {
      if (p >= e || m > 72057594037927936) return -1;
      c = b[p++];
      x += (c & 127) * m;
      m *= 128;
    } while (c & 128);
    VP = p;
    return x;
  }
  function ev(v) {
    const a = [];
    while (v >= 128) { a.push((v % 128) | 128); v = Math.floor(v / 128); }
    a.push(v);
    return new Uint8Array(a);
  }
  function lenField(f, d) { return concat([ev(f * 8 + 2), ev(d.length), d]); }
  function parse(b, s, e) {
    const out = [];
    let p = s;
    while (p < e) {
      const ts = p, k = rv(b, p, e);
      if (k < 8) return null;
      p = VP;
      const f = Math.floor(k / 8), w = k % 8;
      if (w === 0) {
        const v = rv(b, p, e);
        if (v < 0) return null;
        out.push({ f: f, w: w, s: ts, vs: p, e: VP, v: v });
        p = VP;
      } else if (w === 1 || w === 5) {
        const n = w === 1 ? 8 : 4;
        if (p + n > e) return null;
        out.push({ f: f, w: w, s: ts, vs: p, e: p + n });
        p += n;
      } else if (w === 2) {
        const l = rv(b, p, e);
        if (l < 0) return null;
        p = VP;
        if (p + l > e) return null;
        out.push({ f: f, w: w, s: ts, vs: p, e: p + l });
        p += l;
      } else return null;
    }
    return out;
  }
  function rebuild(b, s, e, fields, edits) {
    const parts = [];
    let last = s, changed = false;
    for (const x of fields) {
      if (!edits.has(x)) continue;
      const r = edits.get(x);
      parts.push(b.subarray(last, x.s));
      if (r !== DROP) parts.push(r);
      last = x.e;
      changed = true;
    }
    if (!changed) return null;
    parts.push(b.subarray(last, e));
    return concat(parts);
  }

  const TYPE = utf8("type.googleapis.com/");
  let ANYV = 0;
  function anyName(b, s, e) {
    if (b[s] !== 0x0a) return null;
    const l = rv(b, s + 1, e);
    if (l < 21 || VP + l > e) return null;
    const p = VP;
    if (find(b, TYPE, p, p + TYPE.length) !== p) return null;
    const t = ascii(b, p, p + l);
    if (!t) return null;
    ANYV = p + l;
    return t.slice(Math.max(t.lastIndexOf("."), t.lastIndexOf("/")) + 1);
  }

  let MARK = {}, ALL = [];
  /**
   * 响应侧「可能被改动」的全部触发词。
   * 必须覆盖 transform / clean / isAdElement / isVipPayButton / isVipBarSection / tabFix
   * 用到的每一个字符串，否则预检会错误跳过一个本该改写的响应。
   * 注意：不含 GET 侧专用字面量（page_id / bottom / data_identifier），那些在 onTrpcRequest 里。
   */
  const RESP_TRIGGERS = MARKERS.concat([
    "personal_center_page",   // transform 的 PC_PAGE 分支
    "pb.AdFeed",              // transform 的 AD_FEED 分支
    "PayBgGradientTitleBtn",  // isVipPayButton
    "VIPActivityEntry",       // isVipBarSection（MARKERS 已含，去重无害）
    "GetTabListRsp",          // tabFix（MARKERS 已含）
  ]);
  /**
   * 单趟多模式预检：把全部触发词按「首字节」建索引，正文只扫一遍。
   * 旧写法对每个标记各做一次全文扫描（12×N），200KB 包实测 ~71ms；
   * 这里首字节不匹配时直接跳下一个字节，命中任意一个立即返回。
   */
  let MARKER_INDEX = null;
  function buildMarkerIndex() {
    MARKER_INDEX = new Map();
    for (const m of RESP_TRIGGERS) {
      const nb = utf8(m);
      if (!nb.length) continue;
      const head = nb[0];
      let bucket = MARKER_INDEX.get(head);
      if (!bucket) { bucket = []; MARKER_INDEX.set(head, bucket); }
      bucket.push(nb);
    }
    return MARKER_INDEX;
  }
  function hasAnyMarker(b, s, e) {
    const idx = MARKER_INDEX || buildMarkerIndex();
    for (let i = s; i < e; i++) {
      const bucket = idx.get(b[i]);
      if (!bucket) continue;
      for (const nb of bucket) {
        const len = nb.length;
        if (i + len > e) continue;
        let ok = true;
        for (let j = 1; j < len; j++) {
          if (b[i + j] !== nb[j]) { ok = false; break; }
        }
        if (ok) return true;
      }
    }
    return false;
  }
  function indexMarkers(b, s, e) {
    MARK = {}; ALL = [];
    for (const m of MARKERS) {
      const nb = utf8(m), arr = [];
      for (let p = s; (p = find(b, nb, p, e)) >= 0; p += nb.length) arr.push(p);
      MARK[m] = arr;
      ALL = ALL.concat(arr);
    }
    ALL.sort((x, y) => x - y);
  }
  function inRange(arr, s, e) {
    let lo = 0, hi = arr.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] < s) lo = mid + 1; else hi = mid; }
    return lo < arr.length && arr[lo] < e;
  }
  function has(m, s, e) { return inRange(m ? MARK[m] || [] : ALL, s, e); }

  function kidsOf(b, recs, f) {
    const r = [];
    for (const x of recs) if (x.f === f && x.w === 2) { const k = parse(b, x.vs, x.e); if (k) r.push(k); }
    return r;
  }
  function blocksAt(b, kids) {
    let level = [kids];
    for (const f of [2, 5, 1]) {
      const next = [];
      for (const k of level) for (const c of kidsOf(b, k, f)) next.push(c);
      level = next;
      if (!level.length) break;
    }
    return level;
  }
  function adBlock(b, k) { return k.some(x => x.f === 4 && x.w === 2 && anyName(b, x.vs, x.e) === "AdFeedInfo"); }
  function adAtPath(b, kids) { return blocksAt(b, kids).some(k => adBlock(b, k)); }
  function adOnlyAtPath(b, kids) {
    const l = blocksAt(b, kids);
    return l.length > 0 && l.every(k => adBlock(b, k));
  }
  function wrapsAny(b, k) {
    if (anyName(b, k.vs, k.e)) return true;
    const w = parse(b, k.vs, k.e);
    return !!w && w.some(z => z.f === 2 && z.w === 2 && anyName(b, z.vs, z.e));
  }
  function isAdElement(b, x, kids) {
    for (const k of kids) {
      if (k.w !== 2 || (k.f !== 1 && k.f !== 2 && k.f !== 10)) continue;
      if (k.f === 10 && has("AdFeedInfo", k.vs, k.e) && wrapsAny(b, k)) return true;
      const t = anyName(b, k.vs, k.e);
      if (t && AD_ANY.indexOf(t) >= 0) return true;
    }
    const f1 = kids.find(k => k.f === 1 && k.w === 2), f2 = kids.find(k => k.f === 2 && k.w === 2);
    if (f1 && f2 && f2.e - f2.vs > 3 && f2.e - f2.vs < 64) {
      const t = ascii(b, f2.vs, f2.e), id = ascii(b, f1.vs, f1.e);
      if (t && id && DROP_MODULES.indexOf(t) >= 0 && /\.\d+\.\d+$/.test(id)) return true;
      if (t && id !== null && /^[a-z0-9_]+$/.test(t) && /(^ad_|_ad_|_ad$)/.test(t) && (id === "" || /\.\d+\.\d+$/.test(id))) return true;
    }
    if ((!f1 || f1.e === f1.vs || AD_MODULE_IDS.indexOf(ascii(b, f1.vs, f1.e)) >= 0) && has("AdFeedInfo", x.vs, x.e) && adAtPath(b, kids)) return true;
    const f6 = kids.find(k => k.f === 6 && k.w === 2);
    if (f6 && FEED_MODULE_TAGS.indexOf(ascii(b, f6.vs, f6.e)) >= 0 && has("AdFeedInfo", x.vs, x.e) && adOnlyAtPath(b, kids)) return true;
    return false;
  }
  function isVipPayButton(b, x, kids) {
    const f1 = kids.find(k => k.f === 1 && k.w === 2);
    const name = f1 ? (ascii(b, f1.vs, f1.e) || text(b, f1.vs, f1.e) || "") : "";
    if (!/^(right_top|right)$/.test(name)) return false;
    return find(b, utf8("PayBgGradientTitleBtn"), x.vs, x.e) >= 0;
  }
  function isVipBarSection(b, x, kids) {
    if (find(b, utf8("VIPActivityEntry"), x.vs, x.e) < 0) return false;
    const f4 = kids.find(k => k.f === 4 && k.w === 2);
    const name = f4 ? (ascii(b, f4.vs, f4.e) || "") : "";
    return name === "vip_bar_section" || /_section$/.test(name);
  }
  function tabTitle(b, it) {
    const ik = parse(b, it.vs, it.e);
    if (!ik) return "";
    for (const r of ik) {
      if (r.f === 3 && r.w === 2) return text(b, r.vs, r.e) || ascii(b, r.vs, r.e) || "";
    }
    return "";
  }
  function shouldDropTab(b, it, keys, titles) {
    for (const key of keys) {
      if (find(b, utf8(key), it.vs, it.e) >= 0) return true;
    }
    const title = tabTitle(b, it);
    for (const t of titles) {
      if (t && title.indexOf(t) >= 0) return true;
    }
    return false;
  }
  function tabFix(b, x) {
    const tabType = anyName(b, x.vs, x.e);
    if (!tabType || !/GetTabListRsp$/.test(tabType)) return null;
    const rest = parse(b, ANYV, x.e);
    const v = rest && rest.find(r => r.f === 2 && r.w === 2);
    if (!v) return null;
    const vf = parse(b, v.vs, v.e);
    if (!vf) return null;
    const dropKeys = tabDropKeys(), dropTitles = tabDropTitles();
    if (!dropKeys.length && !dropTitles.length) return null;
    const edits = new Map();
    let dropped = 0;
    for (const it of vf) {
      if (it.w !== 2 || (it.f !== 1 && it.f !== 5 && it.f !== 6)) continue;
      if (shouldDropTab(b, it, dropKeys, dropTitles)) {
        edits.set(it, DROP);
        dropped++;
      }
    }
    if (!dropped) return null;
    const nv = rebuild(b, v.vs, v.e, vf, edits);
    if (!nv) return null;
    return lenField(x.f, concat([b.subarray(x.vs, v.s), lenField(2, nv), b.subarray(v.e, x.e)]));
  }
  function clean(b, s, e, depth) {
    if (depth > 48 || !has(null, s, e)) return null;
    const fs = parse(b, s, e);
    if (!fs) return null;
    const edits = new Map();
    for (const x of fs) {
      if (x.w !== 2 || x.e - x.vs < 2 || !has(null, x.vs, x.e)) continue;
      const kids = parse(b, x.vs, x.e);
      if (!kids || !kids.length) continue;
      if (isVipBarSection(b, x, kids)) { edits.set(x, DROP); continue; }
      if (isVipPayButton(b, x, kids)) { edits.set(x, DROP); continue; }
      if (isAdElement(b, x, kids)) { edits.set(x, DROP); continue; }
      if (has("GetTabListRsp", x.vs, x.e)) {
        const t = tabFix(b, x);
        if (t) { edits.set(x, t); continue; }
      }
      const r = clean(b, x.vs, x.e, depth + 1);
      if (r) edits.set(x, lenField(x.f, r));
    }
    return rebuild(b, s, e, fs, edits);
  }
  const PC_PAGE = utf8("personal_center_page"), AD_FEED = utf8("pb.AdFeed");
  function transform(b, s, e) {
    const top = parse(b, s, e);
    if (!top) return null;
    if (has("teenager_popup_ctrl", s, e)) {
      const isCtrl = top.some(x => {
        if (x.f !== 7 || x.w !== 2) return false;
        const k = parse(b, x.vs, x.e), v = k && k.find(z => z.f === 2 && z.w === 2);
        return !!v && ascii(b, v.vs, v.e) === "teenager_popup_ctrl";
      });
      if (isCtrl) {
        const edits = new Map();
        for (const x of top) if (x.f === 1) edits.set(x, DROP);
        return rebuild(b, s, e, top, edits);
      }
    }
    if (find(b, PC_PAGE, s, e) >= 0) {
      const f5 = top.find(x => x.f === 5 && x.w === 2 && find(b, PC_PAGE, x.vs, x.e) >= 0);
      if (f5) {
        const edits = new Map();
        for (const x of top) if (x.w === 2 && x !== f5 && find(b, AD_FEED, x.vs, x.e) >= 0) edits.set(x, DROP);
        if (edits.size) return rebuild(b, s, e, top, edits);
      }
    }
    return clean(b, s, e, 0);
  }
  function trpcFrame(u8) {
    if (u8.length < 16 || u8[0] !== 0x09 || u8[1] !== 0x30) return null;
    const total = u32(u8, 4), hl = (u8[8] << 8) | u8[9];
    if (total !== u8.length || 16 + hl > total) return null;
    return { hs: 16, he: 16 + hl };
  }
  // 从 tRPC 帧头里取函数名（f7）。请求侧和响应侧都能用。
  // 注意：请求侧函数名可能已被本脚本破坏（G→X），所以还要认 X/Y 开头的变体。
  function funcNameOf(u8, fr) {
    const hd = parse(u8, fr.hs, fr.he);
    const fn = hd && hd.find(x => x.f === 7 && x.w === 2);
    return fn ? ascii(u8, fn.vs, fn.e) : null;
  }
  // 判断一个函数名是否属于开屏广告服务。同时认原始名和已被破坏的变体。
  function isSplashFunc(name) {
    if (!name) return false;
    return /ad_ssp_splash\.splashService\/[A-Za-z]Splash/i.test(name) ||
           /splashService\/[XY]etSplash/i.test(name);
  }
  // 开屏广告响应的内容特征：GDT 素材域 + 曝光/点击追踪域同时出现。
  // 这两个组合只在广告响应里出现，正常 feed / 用户信息响应不会有。
  const SPLASH_NEEDLE_A = utf8("pgdt.gtimg.cn");
  const SPLASH_NEEDLE_B = utf8("c.l.qq.com/click");
  const SPLASH_NEEDLE_C = utf8("interactive_field");
  function looksLikeSplashAd(b, s, e) {
    // 2026-12-04 教训：原来只判「pgdt + c.l.qq.com/click」，getMVLPage 也含这两样，
    // 21 个命中里有 20 个是首页，被整包清空 → 首页打不开、底栏消失。
    // 现在加三条硬约束：
    //   1) 体积 > 800KB（开屏包 1.35MB；首页最大 334KB）
    //   2) 含 interactive_field（开屏独有，首页 0/23）
    //   3) 同时含 pgdt.gtimg.cn 与 c.l.qq.com/click
    if (e - s < 800000) return false;
    if (find(b, SPLASH_NEEDLE_C, s, e) < 0) return false;
    return find(b, SPLASH_NEEDLE_A, s, e) >= 0 && find(b, SPLASH_NEEDLE_B, s, e) >= 0;
  }
  function onTrpcResponse(raw) {
    let u8 = raw, gz = false;
    if (u8[0] === 0x1f && u8[1] === 0x8b) { u8 = gunzip(u8); gz = true; }
    const fr = trpcFrame(u8);
    if (!fr) return null;
    // 开屏广告响应：直接从根上清空。
    // 请求侧虽然破坏了函数名，但服务端可能仍然返回整套广告（实测 1.35MB），
    // 响应侧必须再拦一次。tRPC 响应帧头不带函数名（只有 access_report /
    // qqlive_rsp_head），所以这里靠内容特征判断，而不是靠函数名：
    // 开屏广告响应的独有特征是同时出现 GDT 素材域和曝光/点击追踪域。
    // 依据：2026-12-04 HAR，1.35MB 响应里有 554 个 pgdt.gtimg.cn / c.l.qq.com URL。
    // ⚠️ 2026-12-04 事故：这里原本只靠「pgdt + c.l.qq.com/click」两个特征判断，
    // 结果 getMVLPage（首页信息流）也含这两样东西，21 个大包里有 20 个是首页，
    // 全被当成开屏广告清空 → 首页打不开、底栏消失、其他广告也没清。
    // 修正：必须先用帧头解析出函数名，只有确实是 splashService 时才清空。
    // 响应帧头虽然通常不带 f7（只有 access_report / qqlive_rsp_head），
    // 但能解析出来时才可信；解析不出就退回严格内容特征。
    const rf = funcNameOf(u8, fr);
    // 判定分两条路：
    //   ① 能解析出函数名 → 只认 splashService，绝不动其它接口
    //   ② 解析不出 → 退回内容特征，但必须同时满足「超大包 + 开屏独有字段」
    //      开屏包 1.35MB 且含 interactive_field（首页 getMVLPage 没有，实测 0/23），
    //      这条比原来的「pgdt + c.l.qq.com」严格得多，不会再误伤首页。
    if (rf ? isSplashFunc(rf) : looksLikeSplashAd(u8, fr.he, u8.length)) {
      const out = u8.slice(0, fr.he);
      put32(out, 4, out.length);
      return gz ? gzip(out) : out;
    }
    // 廉价预检：body 里连一个广告标记都没有就直接放行，跳过高开销的索引与解析。
    // i.video.qq.com 根路径承载全部 tRPC 调用，绝大多数响应与广告无关。
    if (!hasAnyMarker(u8, fr.he, u8.length)) return null;
    indexMarkers(u8, fr.he, u8.length);
    const body = transform(u8, fr.he, u8.length);
    if (!body) return null;
    const out = concat([u8.subarray(0, fr.he), body]);
    put32(out, 4, out.length);
    return gz ? gzip(out) : out;
  }
  function isAdFunction(func) {
    if (BLOCK_FUNCS.indexOf(func) >= 0) return true;
    if (/video_ad_ssp_config\.UserSwitch\//.test(func)) return false;
    if (/GetPromotionGlobalConfig/.test(func)) return false;
    if (/SaveMVLSession/.test(func)) return false;
    if (/promotion_limit_svr\.Limit\/LimitWrite/.test(func)) return false;
    return /(?:ad_ssp|video_ad|reward_ad|vip_ad|promotion|splash|GetAds|AdAnchor|GetPauseAd|GetPostAd|GetSlotAdData|GetSearchAdData|GetDownloadAdData|GetPersonalCenterAdData|RewardAd)/i.test(func);
  }
  function onTrpcRequest(raw) {
    let u8 = raw, gz = false;
    if (u8[0] === 0x1f && u8[1] === 0x8b) { u8 = gunzip(u8); gz = true; }
    const fr = trpcFrame(u8);
    if (!fr) return null;
    const hd = parse(u8, fr.hs, fr.he), fn = hd && hd.find(x => x.f === 7 && x.w === 2);
    const func = fn ? ascii(u8, fn.vs, fn.e) : null;
    if (func && /\/getNaviPage$/.test(func) && find(u8, utf8("page_id"), fr.he, u8.length) >= 0 && find(u8, utf8("bottom"), fr.he, u8.length) >= 0) {
      const key = utf8("data_identifier"), kp = find(u8, key, fr.he, u8.length);
      if (kp >= 0) {
        const out = u8.slice();
        let p = kp + key.length;
        while (p < out.length && (out[p] < 48 || out[p] > 57)) p++;
        const s = p;
        while (p < out.length && out[p] >= 48 && out[p] <= 57) p++;
        if (p > s) {
          const id = utf8(("0000000000000000000" + Date.now()).slice(-(p - s)));
          if (id.length === p - s) {
            out.set(id, s);
            return gz ? gzip(out) : out;
          }
        }
      }
    }
    if (!func || !isAdFunction(func)) return null;
    const nb = utf8(func.slice(func.lastIndexOf("/") + 1)), out = u8.slice();
    for (let p = fr.hs; (p = find(out, nb, p, fr.he)) >= 0; p += nb.length) out[p] = out[p] === 0x58 ? 0x59 : 0x58;
    return gz ? gzip(out) : out;
  }

  function jHead(b, p) {
    const c = b[p];
    let tag = c >> 4;
    const t = c & 15;
    p++;
    if (tag === 15) tag = b[p++];
    VP = p;
    return [tag, t];
  }
  function jInt(b, p) {
    const h = jHead(b, p);
    p = VP;
    let v;
    if (h[1] === 12) v = 0;
    else if (h[1] === 0) { v = (b[p] << 24) >> 24; p += 1; }
    else if (h[1] === 1) { v = ((b[p] << 24) >> 16) | b[p + 1]; p += 2; }
    else if (h[1] === 2) { v = u32(b, p) | 0; p += 4; }
    else if (h[1] === 3) { v = u32(b, p) * 4294967296 + u32(b, p + 4); p += 8; }
    else throw new Error("jce int");
    VP = p;
    return v;
  }
  function jSkip(b, p, t, e) {
    let q;
    switch (t) {
      case 0: q = p + 1; break;
      case 1: q = p + 2; break;
      case 2: case 4: q = p + 4; break;
      case 3: case 5: q = p + 8; break;
      case 6: q = p + 1 + b[p]; break;
      case 7: q = p + 4 + u32(b, p); break;
      case 8: case 9: {
        const n = jInt(b, p) * (t === 8 ? 2 : 1);
        q = VP;
        if (n < 0) throw new Error("jce count");
        for (let i = 0; i < n; i++) { const h = jHead(b, q); q = jSkip(b, VP, h[1], e); }
        break;
      }
      case 10: {
        q = p;
        for (;;) {
          const h = jHead(b, q);
          q = VP;
          if (h[1] === 11) break;
          q = jSkip(b, q, h[1], e);
        }
        break;
      }
      case 11: case 12: q = p; break;
      case 13: {
        jHead(b, p);
        const n = jInt(b, VP);
        q = VP + n;
        break;
      }
      default: throw new Error("jce type " + t);
    }
    if (q > e) throw new Error("jce overflow");
    return q;
  }
  function jFields(b, s, e) {
    const out = [];
    let p = s;
    while (p < e) {
      const h = jHead(b, p), vs = VP;
      if (h[1] === 11) throw new Error("jce end");
      const q = jSkip(b, vs, h[1], e);
      out.push({ tag: h[0], t: h[1], s: p, vs: vs, e: q });
      p = q;
    }
    if (p !== e) throw new Error("jce tail");
    return out;
  }
  function jHeadEnc(tag, t) { return tag < 15 ? [(tag << 4) | t] : [0xf0 | t, tag]; }
  function jIntEnc(tag, v) {
    if (v === 0) return new Uint8Array(jHeadEnc(tag, 12));
    if (v >= -128 && v <= 127) return new Uint8Array(jHeadEnc(tag, 0).concat([v & 255]));
    if (v >= -32768 && v <= 32767) return new Uint8Array(jHeadEnc(tag, 1).concat([(v >> 8) & 255, v & 255]));
    return new Uint8Array(jHeadEnc(tag, 2).concat([(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]));
  }
  function jSimpleList(tag, d) { return concat([new Uint8Array(jHeadEnc(tag, 13).concat([0])), jIntEnc(0, d.length), d]); }
  function jStr(b, x) {
    if (x.t === 6) return ascii(b, x.vs + 1, x.e);
    if (x.t === 7) return ascii(b, x.vs + 4, x.e);
    return null;
  }
  function jRebuild(b, s, e, fields, edits) {
    const parts = [];
    let last = s, changed = false;
    for (const x of fields) {
      if (!edits.has(x)) continue;
      parts.push(b.subarray(last, x.s));
      const r = edits.get(x);
      if (r !== DROP) parts.push(r);
      last = x.e;
      changed = true;
    }
    if (!changed) return null;
    parts.push(b.subarray(last, e));
    return concat(parts);
  }
  function fixTeenConfig(b, s, e) {
    const fs = jFields(b, s, e);
    const code = fs.find(x => x.tag === 9);
    const sc = code ? jStr(b, code) : null;
    if (!sc || !/^[0-9A-F]{32,}$/.test(sc)) return null;
    const edits = new Map();
    for (const x of fs) {
      if (x.tag === 4 && x.t !== 12) edits.set(x, jIntEnc(4, 0));
      if ((x.tag === 6 || x.tag === 10) && x.t === 10) edits.set(x, DROP);
    }
    return jRebuild(b, s, e, fs, edits);
  }
  function fixPlayTips(b, s, e) {
    const fs = jFields(b, s, e), m = fs.find(x => x.tag === 1 && x.t === 8);
    if (!m) return null;
    const n = jInt(b, m.vs);
    let q = VP;
    const keep = [];
    let dropped = 0;
    for (let i = 0; i < n; i++) {
      const st = q;
      const hk = jHead(b, q), kvs = VP, ke = jSkip(b, kvs, hk[1], e);
      const key = jStr(b, { t: hk[1], vs: kvs, e: ke });
      const hv = jHead(b, ke), ve = jSkip(b, VP, hv[1], e);
      if (key === "4_operator_info") dropped++;
      else keep.push(b.subarray(st, ve));
      q = ve;
    }
    if (q !== m.e || !dropped) return null;
    const enc = concat([new Uint8Array(jHeadEnc(1, 8)), jIntEnc(0, keep.length)].concat(keep));
    const edits = new Map();
    edits.set(m, enc);
    return jRebuild(b, s, e, fs, edits);
  }
  function fixRollAds(b, s, e) {
    const fs = jFields(b, s, e), l = fs.find(x => x.tag === 2 && x.t === 9);
    if (!l || jInt(b, l.vs) <= 0 || find(b, utf8("livemsg"), l.vs, l.e) < 0) return null;
    const edits = new Map();
    edits.set(l, concat([new Uint8Array(jHeadEnc(2, 9)), jIntEnc(0, 0)]));
    return jRebuild(b, s, e, fs, edits);
  }
  function fixPauseAd(b, s, e) {
    const fs = jFields(b, s, e), w = fs.find(x => x.tag === 1 && x.t === 10);
    if (!w || b[w.e - 1] !== 0x0b) return null;
    const ws = jFields(b, w.vs, w.e - 1), l = ws.find(x => x.tag === 1 && x.t === 13);
    if (!l) return null;
    jHead(b, l.vs);
    const n = jInt(b, VP), ds = VP;
    if (ds + n !== l.e) return null;
    const inner = jFields(b, ds, l.e), list = inner.find(x => x.tag === 0 && x.t === 9);
    if (!list || jInt(b, list.vs) <= 0 || find(b, utf8("livemsg"), list.vs, list.e) < 0) return null;
    const le = new Map();
    le.set(l, jSimpleList(1, concat([new Uint8Array(jHeadEnc(0, 9)), jIntEnc(0, 0)])));
    const nw = concat([b.subarray(w.s, w.vs), jRebuild(b, w.vs, w.e - 1, ws, le), new Uint8Array([0x0b])]);
    const edits = new Map();
    edits.set(w, nw);
    return jRebuild(b, s, e, fs, edits);
  }
  function fixSplash(b, s, e) {
    if (find(b, utf8("ad_splash"), s, e) < 0 && find(b, utf8("SpaServerData"), s, e) < 0) return null;
    const fs = jFields(b, s, e), edits = new Map();
    for (const x of fs) {
      if ((x.tag === 2 || x.tag === 3 || x.tag === 4) && x.t === 9 && jInt(b, x.vs) > 0) edits.set(x, concat([new Uint8Array(jHeadEnc(x.tag, 9)), jIntEnc(0, 0)]));
    }
    return edits.size ? jRebuild(b, s, e, fs, edits) : null;
  }
  function onJce(raw) {
    const b = raw, n = b.length;
    if (n < 100 || b[0] !== 0x13 || u32(b, 1) !== n || b[n - 1] !== 0x03) return null;
    const cmd = (b[8] << 16) | (b[9] << 8) | b[10];
    const fix = cmd === JCE_TEEN_CONFIG ? fixTeenConfig : cmd === JCE_PLAY_TIPS ? fixPlayTips : JCE_ROLL_ADS.indexOf(cmd) >= 0 ? fixRollAds : cmd === JCE_PAUSE_AD ? fixPauseAd : cmd === JCE_SPLASH ? fixSplash : null;
    if (!fix) return null;
    const gz = find(b, new Uint8Array([0x1f, 0x8b, 0x08]), 60, Math.min(n, 140));
    if (gz < 4) return null;
    const inner = gunzip(b.subarray(gz, n - 1));
    const m = inner.length;
    if (u32(b, gz - 4) !== m || m < 18 || inner[0] !== 0x26 || u32(inner, 1) !== m || inner[m - 1] !== 0x28) return null;
    const top = jFields(inner, 16, m - 1), body = top.find(x => x.tag === 1 && x.t === 13);
    if (!body) return null;
    jHead(inner, body.vs);
    const bl = jInt(inner, VP), bs = VP;
    if (bs + bl !== body.e) return null;
    const nb = fix(inner, bs, bs + bl);
    if (!nb) return null;
    const ni = concat([inner.subarray(0, body.s), jSimpleList(1, nb), inner.subarray(body.e, m)]);
    put32(ni, 1, ni.length);
    const head = b.slice(0, gz);
    put32(head, gz - 4, ni.length);
    const out = concat([head, gzip(ni), new Uint8Array([0x03])]);
    put32(out, 1, out.length);
    return out;
  }

  const SIMPLE_KEY = "simple_mode_config";
  function patchSimpleMode(js) {
    let o;
    try { o = JSON.parse(js); } catch (x) { return null; }
    if (!o || typeof o !== "object" || Array.isArray(o)) return null;
    const fc = o.feature_config && typeof o.feature_config === "object" ? o.feature_config : {};
    const whitelist = tabBarCutWhitelist();
    if (o.enable === 1 && fc.enable === 1 && fc.tab_bar_cut_enable === 1 && fc.tab_bar_cut_whitelist === whitelist) return null;
    fc.enable = 1;
    fc.tab_bar_cut_enable = 1;
    fc.tab_bar_cut_whitelist = whitelist;
    o.enable = 1;
    o.feature_config = fc;
    return JSON.stringify(o);
  }

  function simpleModeJson() {
    return JSON.stringify({ enable: 1, launch_config: { enable: 1, delay_create_tab_enable: 1, delay_create_tab_whitelist: "" }, feature_config: { enable: 1, tab_bar_cut_enable: 1, tab_bar_cut_whitelist: tabBarCutWhitelist() } });
  }
  function simpleModeEntry() {
    const v = concat([lenField(1, utf8(simpleModeJson())), ev(16), ev(11276), lenField(4, utf8(SIMPLE_KEY))]);
    return concat([lenField(1, utf8(SIMPLE_KEY)), lenField(2, v)]);
  }
  function patchNoQuic(js) {
    let o;
    try { o = JSON.parse(js); } catch (x) { return null; }
    const q = o && o.quic;
    if (!q || typeof q !== "object" || (q.enabled === false && q.allPbReqEnabled === false && q.allJceReqEnabled === false)) return null;
    q.enabled = false;
    q.allPbReqEnabled = false;
    q.allJceReqEnabled = false;
    return JSON.stringify(o);
  }
  function patchNoPreResolve(js) {
    let o;
    try { o = JSON.parse(js); } catch (x) { return null; }
    if (!o || typeof o !== "object" || Array.isArray(o) || (o.enablePreResolve === false && o.enableNac === false && o.enableHdns === false)) return null;
    o.enablePreResolve = false;
    o.enableNac = false;
    o.enableHdns = false;
    return JSON.stringify(o);
  }
   const AB_PATCH = { simple_mode_config: patchSimpleMode, ios_nx_netframework_compatible: patchNoQuic, ios_nx_netframework_compatible_bbtf: patchNoQuic, network_resolve_config: patchNoPreResolve };
  const AB_NEEDLES = [utf8(SIMPLE_KEY), utf8("ios_nx_netframework_compatible"), utf8("network_resolve_config")];
  function onAbConfig(raw) {
    let u8 = raw, gz = false;
    if (u8[0] === 0x1f && u8[1] === 0x8b) { u8 = gunzip(u8); gz = true; }
    const top = parse(u8, 0, u8.length);
    if (!top) return null;
    const edits = new Map();
    let found = false;
    for (const x of top) {
      if (x.f !== 3 || x.w !== 2 || !AB_NEEDLES.some(kb => find(u8, kb, x.vs, x.e) >= 0)) continue;
      const ef = parse(u8, x.vs, x.e);
      const k = ef && ef.find(z => z.f === 1 && z.w === 2), v = ef && ef.find(z => z.f === 2 && z.w === 2);
      const key = k && v ? ascii(u8, k.vs, k.e) : null;
      if (!key || !Object.prototype.hasOwnProperty.call(AB_PATCH, key)) continue;
      const vf = parse(u8, v.vs, v.e), j = vf && vf.find(z => z.f === 1 && z.w === 2);
      if (!j) continue;
      if (key === SIMPLE_KEY) found = true;
      const js = text(u8, j.vs, j.e), nj = js ? AB_PATCH[key](js) : null;
      if (!nj) continue;
      const vm = new Map();
      vm.set(j, lenField(1, utf8(nj)));
      const nv = rebuild(u8, v.vs, v.e, vf, vm);
      const em = new Map();
      em.set(v, lenField(2, nv));
      edits.set(x, lenField(3, rebuild(u8, x.vs, x.e, ef, em)));
    }
    let out = rebuild(u8, 0, u8.length, top, edits);
    if (!out && !found && top.some(x => x.f === 1 && x.w === 0 && x.v === 100) && top.some(x => x.f === 3 && x.w === 2)) out = concat([u8, lenField(3, simpleModeEntry())]);
    if (!out) return null;
    return gz ? gzip(out) : out;
  }
  const VIP_TAB_IMPL_TOGGLES = ["tab_vip_toggle_enable_viptab_kmm_ios", "tab_vip_toggle_enable_viptab_kmm_ipad", "tab_vip_toggle_enable_viptab_kmm_harmony"];
  const VIP_TAB_EXIST_TOGGLES = ["enable_new_home_bottom_tab", "tab_vip_toggle_enable_viptab_h5_channel_kmm_platform", "tab_vip_toggle_enable_viptab_h5_channel_refresh", "tab_vip_toggle_enable_viptab_tec_record"];
  function vipTabToggles() {
    const out = VIP_TAB_IMPL_TOGGLES.slice();
    if (argEnabled("HideVipTab")) out.push.apply(out, VIP_TAB_EXIST_TOGGLES);
    return out;
  }
  function onTabToggle(raw) {
    let u8 = raw, gz = false;
    if (u8[0] === 0x1f && u8[1] === 0x8b) { u8 = gunzip(u8); gz = true; }
    const top = parse(u8, 0, u8.length);
    if (!top) return null;
    const edits = new Map();
    const toggles = vipTabToggles();
    for (const x of top) {
      if (x.f !== 3 || x.w !== 2) continue;
      const ef = parse(u8, x.vs, x.e);
      if (!ef) continue;
      const kf = ef.find(z => z.f === 1 && z.w === 2);
      const key = kf ? ascii(u8, kf.vs, kf.e) : null;
      if (!key || toggles.indexOf(key) < 0) continue;
      const vf = ef.find(z => z.f === 2 && z.w === 2);
      if (!vf) continue;
      const sub = parse(u8, vf.vs, vf.e);
      if (!sub) continue;
      const val = sub.find(z => z.f === 2 && z.w === 0);
      if (!val || val.v === 0) continue;
      const vm = new Map();
      vm.set(val, concat([ev(16), ev(0)]));
      const nv = rebuild(u8, vf.vs, vf.e, sub, vm);
      if (!nv) continue;
      const em = new Map();
      em.set(vf, lenField(2, nv));
      const ne = rebuild(u8, x.vs, x.e, ef, em);
      if (ne) edits.set(x, lenField(3, ne));
    }
    if (!edits.size) return null;
    const out = rebuild(u8, 0, u8.length, top, edits);
    return gz ? gzip(out) : out;
  }

  function main() {
    const url = $request.url || "", host = (url.split("/")[2] || "").split(":")[0];
    const isResp = typeof $response !== "undefined" && $response !== null;
    try {
      if (!isResp) {
        const b = host === "i.video.qq.com" ? toU8($request.bodyBytes) : null;
        const r = b && b.length ? onTrpcRequest(b) : null;
        $done(r ? { bodyBytes: toBuf(r) } : {});
        return;
      }
      if (host === "rdelivery.qq.com") {
        const s = typeof $response.body === "string" ? $response.body : "";
        const o = /"tab_gray"\s*:\s*true/.test(s) ? s.replace(/("tab_gray"\s*:\s*)true/, "$1false") : null;
        $done(o ? { body: o } : {});
        return;
      }
      const b = toU8($response.bodyBytes);
      let r = null;
      if (b && b.length) {
        if (host === "i.video.qq.com") r = onTrpcResponse(b);
        else if (host === "iacc.qq.com") r = onJce(b);
        else if (host === "config.ab.qq.com" && url.split("?")[0].endsWith("/tab/GetTabRemoteConfig")) r = onAbConfig(b);
      }
      $done(r ? { bodyBytes: toBuf(r) } : {});
    } catch (e) {
      console.log("txvideo-ad-clean: " + e);
      $done({});
    }
  }
  function isGzip(u8) {
    return !!u8 && u8.length > 2 && u8[0] === 0x1f && u8[1] === 0x8b && u8[2] === 8;
  }
  function copyHeaders(headers) {
    const out = {};
    if (headers && typeof headers === "object") {
      for (const key in headers) {
        if (Object.prototype.hasOwnProperty.call(headers, key)) out[key] = headers[key];
      }
    }
    return out;
  }
  function dropHeader(headers, name) {
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === name) delete headers[key];
    }
  }
  function binaryResult(out, headers, inputGzip) {
    const h = copyHeaders(headers);
    dropHeader(h, "content-length");
    if (isGzip(out)) {
      if (inputGzip) {
        dropHeader(h, "content-encoding");
        h["Content-Encoding"] = "gzip";
      }
    } else {
      dropHeader(h, "content-encoding");
    }
    return { body: out, headers: h };
  }
  function textResult(body, headers) {
    const h = copyHeaders(headers);
    dropHeader(h, "content-encoding");
    dropHeader(h, "content-length");
    return { body: body, headers: h };
  }
  function utf8Decode(u8) {
    return u8 && u8.length ? text(u8, 0, u8.length) || "" : "";
  }
  function loonMain() {
    const url = (typeof $request !== "undefined" && $request && $request.url) || "";
    const host = (url.split("/")[2] || "").split(":")[0];
    const isResp = typeof $response !== "undefined" && $response !== null;
    try {
      if (!isResp) {
        if (host === "i.video.qq.com" || host === "pre.video.qq.com") {
          const raw = $request.body !== undefined ? $request.body : $request.bodyBytes;
          const b = toU8(raw);
          const r = b && b.length ? onTrpcRequest(b) : null;
          if (!r) { $done({}); return; }
          // 请求体被改写后必须同步 Content-Length。
          // Loon 回写 body 时不会自动改这个头，长度对不上服务端会直接丢帧，
          // 表现为 HAR 里该请求 status=0、timings 全 -1（连接建立后无响应）。
          const rh = copyHeaders($request.headers);
          for (const key of Object.keys(rh)) {
            if (key.toLowerCase() === "content-length") delete rh[key];
          }
          rh["Content-Length"] = String(r.length);
          $done({ body: r, headers: rh });
          return;
        }
        $done({});
        return;
      }
      const raw = $response.body !== undefined ? $response.body : $response.bodyBytes;
      const b = toU8(raw);
      const inputGzip = isGzip(b);
      if (host === "i.video.qq.com" || host === "pre.video.qq.com") {
        const r = b && b.length ? onTrpcResponse(b) : null;
        $done(r ? binaryResult(r, $response.headers, inputGzip) : {});
        return;
      }
      if (host === "iacc.qq.com") {
        const r = b && b.length ? onJce(b) : null;
        $done(r ? binaryResult(r, $response.headers, inputGzip) : {});
        return;
      }
      if ((host === "config.ab.qq.com" || host === "tconfig.ab.qq.com" || host === "tab.video.qq.com") && url.split("?")[0].endsWith("/tab/GetTabRemoteConfig")) {
        const r = b && b.length ? onAbConfig(b) : null;
        $done(r ? binaryResult(r, $response.headers, inputGzip) : {});
        return;
      }
      if ((host === "config.ab.qq.com" || host === "tconfig.ab.qq.com") && url.split("?")[0].endsWith("/tab/GetTabToggle")) {
        const r = b && b.length ? onTabToggle(b) : null;
        $done(r ? binaryResult(r, $response.headers, inputGzip) : {});
        return;
      }
      if (host === "rdelivery.qq.com" && url.split("?")[0].endsWith("/v1/sdkconfig/get")) {
        const plain = b ? (isGzip(b) ? gunzip(b) : b) : null;
        const s = typeof raw === "string" ? raw : utf8Decode(plain);
        const o = /"tab_gray"\s*:\s*true/.test(s) ? s.replace(/("tab_gray"\s*:\s*)true/, "$1false") : null;
        $done(o ? textResult(o, $response.headers) : {});
        return;
      }
      $done({});
    } catch (e) {
      console.log("txvideo-loon: " + e);
      $done({});
    }
  }
  loonMain();
})();
