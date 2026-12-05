/**
 * 腾讯视频 · 请求拦截轻量脚本（Loon）
 * 版本: 2026-12-05.r31
 * 协议: tRPC / protobuf / gzip
 * 说明: 仅处理 i.video.qq.com / pre.video.qq.com 请求侧广告函数破坏与 getNaviPage 缓存刷新，
 *       将高频请求解析体积从全量脚本降至 ~8KB，降低冷启动并发编译开销与超时风险。
 */
const SCRIPT_VERSION = "2026-12-05.r31";
console.log(`[TencentVideo-Req] ${SCRIPT_VERSION}`);

(() => {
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
  const BLOCK_SET = new Set(BLOCK_FUNCS);

  function utf8(s) {
    const e = encodeURIComponent(s), a = [];
    for (let i = 0; i < e.length; i++) {
      if (e[i] === "%") { a.push(parseInt(e.substr(i + 1, 2), 16)); i += 2; }
      else a.push(e.charCodeAt(i));
    }
    return new Uint8Array(a);
  }
  function ascii(b, s, e) {
    let r = "";
    for (let i = s; i < e; i++) { if (b[i] < 32 || b[i] > 126) return null; r += String.fromCharCode(b[i]); }
    return r;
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
  function toU8(x) {
    if (!x) return null;
    const tag = Object.prototype.toString.call(x);
    if (tag === "[object Uint8Array]") return x;
    if (tag === "[object ArrayBuffer]") return new Uint8Array(x);
    if (ArrayBuffer.isView(x)) return new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
    if (Array.isArray(x)) {
      const u = new Uint8Array(x.length);
      for (let i = 0; i < x.length; i++) u[i] = x[i] & 255;
      return u;
    }
    if (typeof x === "string") {
      const u = new Uint8Array(x.length);
      for (let i = 0; i < x.length; i++) u[i] = x.charCodeAt(i) & 255;
      return u;
    }
    return null;
  }
  function pickBytes(msg) {
    if (!msg) return null;
    const a = toU8(msg.bodyBytes);
    if (a && a.length) return a;
    const b = toU8(msg.body);
    return b && b.length ? b : null;
  }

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
  function trpcFrame(u8) {
    if (u8.length < 16 || u8[0] !== 0x09 || u8[1] !== 0x30) return null;
    const total = u32(u8, 4), hl = (u8[8] << 8) | u8[9];
    if (total !== u8.length || 16 + hl > total) return null;
    return { hs: 16, he: 16 + hl };
  }
  function isAdFunction(func) {
    if (BLOCK_SET.has(func)) return true;
    if (/video_ad_ssp_config\.UserSwitch\//.test(func)) return false;
    if (/GetPromotionGlobalConfig/.test(func)) return false;
    if (/SaveMVLSession/.test(func)) return false;
    if (/promotion_limit_svr\.Limit\/Limit(?:Write|Read)/.test(func)) return false;
    return /(?:ad_ssp|video_ad|reward_ad|vip_ad|promotion|splash|GetAds|AdAnchor|GetPauseAd|GetPostAd|GetSlotAdData|GetSearchAdData|GetDownloadAdData|GetPersonalCenterAdData|RewardAd)/i.test(func);
  }
  let NAVI_KEYS = null;
  function getNaviKeys() {
    return NAVI_KEYS || (NAVI_KEYS = [utf8("page_id"), utf8("bottom"), utf8("data_identifier")]);
  }
  function onTrpcRequest(raw) {
    let u8 = raw, gz = false;
    if (u8[0] === 0x1f && u8[1] === 0x8b) { u8 = gunzip(u8); gz = true; }
    const fr = trpcFrame(u8);
    if (!fr) return null;
    const hd = parse(u8, fr.hs, fr.he), fn = hd && hd.find(x => x.f === 7 && x.w === 2);
    const func = fn ? ascii(u8, fn.vs, fn.e) : null;
    if (!func) return null;
    if (/\/getNaviPage$/.test(func)) {
      const [REQ_PAGE_ID, REQ_BOTTOM, REQ_DATA_ID] = getNaviKeys();
      if (find(u8, REQ_PAGE_ID, fr.he, u8.length) >= 0 && find(u8, REQ_BOTTOM, fr.he, u8.length) >= 0) {
        const kp = find(u8, REQ_DATA_ID, fr.he, u8.length);
        if (kp >= 0) {
          const out = u8.slice();
          let p = kp + REQ_DATA_ID.length;
          const scanEnd = Math.min(out.length, p + 4);
          while (p < scanEnd && (out[p] < 48 || out[p] > 57)) p++;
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
    }
    if (!isAdFunction(func)) return null;
    const out = u8.slice();
    if (fn && fn.e > fn.vs) {
      out[fn.vs] = 0x00;
    } else {
      const nb = utf8(func.slice(func.lastIndexOf("/") + 1));
      for (let p = fr.hs; (p = find(out, nb, p, fr.he)) >= 0; p += nb.length) out[p] = 0x00;
    }
    return gz ? gzip(out) : out;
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
  function loonMain() {
    try {
      const b = pickBytes(typeof $request !== "undefined" ? $request : null);
      const r = b && b.length ? onTrpcRequest(b) : null;
      if (!r) { $done({}); return; }
      const rh = copyHeaders($request.headers);
      for (const key of Object.keys(rh)) {
        const lk = key.toLowerCase();
        if (lk === "content-length" || lk === "transfer-encoding") delete rh[key];
      }
      rh["Content-Length"] = String(r.length);
      $done({ body: r, headers: rh });
    } catch (e) {
      console.log("txvideo-req: " + e);
      $done({});
    }
  }
  loonMain();
})();
