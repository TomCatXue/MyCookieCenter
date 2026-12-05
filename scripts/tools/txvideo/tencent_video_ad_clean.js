/**
 * 腾讯视频 · 全量广告净化（tRPC 响应与 VIP 页主脚本）
 * 版本: 2026-12-05.r33
 * 协议: tRPC / protobuf / gzip
 *
 * r33 (2026-12-05)：删底栏「短视频」频道 tab（9.04.66 KMM 新架构）。
 *   底栏 tab 已不再由 GetTabListRsp / simple_mode_config 控制，改由
 *   PBChannelListResponse（40700B）频道列表渲染。新增 dropChannelTab：
 *   删 channelId=120121（短视频）频道项，保留首页/NBA/短剧/X剧场等其余 47 项。
 *   好物是 vmall H5 独立 tab，不走频道列表，待单独处理。
 *   实测 40700B→39929B，8 项检查 0 失败，八份 HAR 2560 帧 0 错误。
 *
 * r32 (2026-12-05)：修复进入 VIP 页后续次顶部白块及闪退（v1.6.0 回归）：
 *   1. 移除 vipAttentFix：calendar_date 内无 f1 的 Attent 字段实为 VIPCalendarInfo.f8
 *      （预约按钮文案/状态配置，并非独立卡片）；真正「即将上映 / 预约」模块是 vip_coming_show
 *      （dropVipMods 已移除），删掉 f8 会导致 calendar_date 内部结构缺字段而引发闪退。
 *   2. 将 page_offset=0 的 today（vip_today）移除改为可选项 HideVipToday（默认 false）：
 *      page_offset=0 仅含 today 与 h5cell 两块，若双删使 page_offset=0 返回 0 个模块
 *      （top.f3=[] 而 hasNextPage=1），KMM 在后续重进时日历上方易出现空白并触发分页异常闪退。
 *      默认保留 today + 移除 h5cell / vip_coming_show；如需测试仅留日历+故事可手动开启开关。
 *   完整变更历史归档于同目录 README.md。
 */
const SCRIPT_VERSION = "2026-12-05.r33";
console.log(`[TencentVideo] ${SCRIPT_VERSION}`);

(() => {
  const ARG_DEFAULTS = { HideShortDrama: true, HideVipTab: false, HideGoods: true, HideVipToday: false };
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
  // 2026-12-04：移出 LoadingConfig / PreloadResourceInfo。
  // 这两个是播放器加载配置和预加载资源清单，不是广告；删掉会导致首页视频打不开/白屏。
  // 保留的 4 项都是确认的广告响应类型（InnerAd* 是运营浮层，仅在 adBlock 路径下参与判定）。
  const AD_ANY = ["AdResponseInfo", "InnerAdPromotionEventList", "InnerAdCommonPromotionEventActivityList", "AdFeedInfo"];
  // 单独的强判据集合：只有这两类能作为"这是广告"的独立证据
  const AD_STRONG = ["AdResponseInfo", "AdFeedInfo"];
  const DROP_MODULES = ["user_center_more_function"];
  const AD_MODULE_IDS = ["outerPaster"];
  const FEED_MODULE_TAGS = ["waterfall_feeds_module_mergeid"];
  // 2026-12-04：移出 "_ad"（会命中 ad_config / ad_switch / ad_free 等配置模块，
  // 删掉这些反而让客户端退回默认、广告变多）。
  // 同时移出 "ad.page.detail.vipbtn"（死标记，代码里没有任何判定用它）。
  // 2026-12-04：补 "outerPaster"（AD_MODULE_IDS 的内容）。不补的话，
  // 只含 outerPaster 的响应连预检都过不了，AD_MODULE_IDS 分支永远进不去 = 死代码。
  // 2026-12-04：补 "mission_center_ad_video_card" —— 移出 "_ad" 后这类广告卡漏杀了
  // （HAR 实测 MVLSecondPageService/getMVLPage 里 2.2KB 的广告卡从"能删"变"放行"）。
  // 只补这一个具体名字，不恢复过宽的 "_ad"。
  // 2026-12-04：用 "vip_coming_show" / "VIPBenefitsHeadInfoCard" 替代 "calendar_date"，
  // 只删 VIP 页「即将上映」与头卡推广，不再改动 calendar_date 内部结构。
  // 2026-12-05：移出 "calendar_date"（完整保留月历与月份卡内剧集日程，不再改动其内部），
  // 改补 "VipH5Card" 以在 page_offset=0 捕获并移除内嵌推广 H5 模块（h5cell / exclusive-center）。
  // 2026-12-05：补 "PBChannelListResponse" —— r33 底栏频道 tab 精简的触发标记。
  // 9.04.66 底栏 tab 由 PBChannelListResponse 渲染，删「短视频」(120121) 需命中它。
  const MARKERS = ["AdFeedInfo", "AdResponseInfo", "InnerAd", "LoadingConfig", "PreloadResourceInfo", "GetTabListRsp", "teenager_popup_ctrl", "PayBgGradientTitleBtn", "VIPActivityEntry", "outerPaster", "mission_center_ad_video_card", "vip_coming_show", "vip_today", "VIPBenefitsHeadInfoCard", "VipH5Card", "PBChannelListResponse"].concat(DROP_MODULES);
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
    // 2026-12-04：不同 Loon 版本在 binary_body_mode 下暴露的形态不一致，
    // 可能是普通 Array 甚至字符串。原来一律返回 null → 响应侧一次都不执行，
    // 表现为「页面正常但广告去不掉」，且没有任何日志。这里补上兜底转换。
    if (Array.isArray(x)) {
      const u = new Uint8Array(x.length);
      for (let i = 0; i < x.length; i++) u[i] = x[i] & 255;
      return u;
    }
    if (typeof x === "string") {
      // latin1 逐字节转换（binary 场景下字符串每个码位就是一个字节）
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
    // 2026-12-04：原来 ISIZE 一不符就 throw，整包被 catch 后原样放行 → 广告照旧。
    // 拼接式 gzip（大响应、流式下发常见，开屏 1.35MB 尤其可能）必然不符。
    // 现在：ISIZE 只是第一个 member 的长度校验，不符时退回「直接用已解出的数据」，
    // 并尝试继续解后续 member 拼接。
    // 2026-12-04：先检查后面还有没有下一个 member。
    // 原来先判 ISIZE 相等就 return，导致「第一段恰好合法 + 后面还有 member」
    // 这种最常见的情况直接丢掉后续数据（实测只解出 'hello ' 丢了 'world'）。
    let next = r.end + 8;
    const hasMore = next + 10 <= b.length && b[next] === 0x1f && b[next + 1] === 0x8b && b[next + 2] === 8;
    if (!hasMore) {
      // 单 member：ISIZE 匹配就返回，不匹配也返回（宁可少校验也不整包放行）
      return r.data;
    }
    // 多 member：逐段解出来拼接
    try {
      const parts = [r.data];
      while (next + 10 <= b.length && b[next] === 0x1f && b[next + 1] === 0x8b && b[next + 2] === 8) {
        let q = next + 10;
        const ff = b[next + 3];
        if (ff & 4) q += 2 + (b[q] | (b[q + 1] << 8));
        if (ff & 8) { while (q < b.length && b[q]) q++; q++; }
        if (ff & 16) { while (q < b.length && b[q]) q++; q++; }
        if (ff & 2) q += 2;
        const rr = inflate(b, q);
        parts.push(rr.data);
        next = rr.end + 8;
      }
      if (parts.length > 1) {
        let total = 0;
        for (const pt of parts) total += pt.length;
        const merged = new Uint8Array(total);
        let off = 0;
        for (const pt of parts) { merged.set(pt, off); off += pt.length; }
        return merged;
      }
    } catch (e2) { /* 拼接失败，退回第一段 */ }
    // 兜底：直接返回已解出的数据，不再抛错（宁可少解也不能整包放行广告）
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
  let INDEX_MAP = null;
  function buildIndexMap() {
    INDEX_MAP = new Map();
    for (const m of MARKERS) {
      const nb = utf8(m);
      if (!nb.length) continue;
      const head = nb[0];
      let bucket = INDEX_MAP.get(head);
      if (!bucket) { bucket = []; INDEX_MAP.set(head, bucket); }
      bucket.push({ m, nb });
    }
    return INDEX_MAP;
  }
  function indexMarkers(b, s, e) {
    const idx = INDEX_MAP || buildIndexMap();
    MARK = {};
    for (const m of MARKERS) MARK[m] = [];
    ALL = [];
    for (let i = s; i < e; i++) {
      const bucket = idx.get(b[i]);
      if (!bucket) continue;
      for (const item of bucket) {
        const nb = item.nb, len = nb.length;
        if (i + len > e) continue;
        let ok = true;
        for (let j = 1; j < len; j++) {
          if (b[i + j] !== nb[j]) { ok = false; break; }
        }
        if (ok) {
          MARK[item.m].push(i);
          ALL.push(i);
        }
      }
    }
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
  // 2026-12-04：原来写死 f===4 && name==="AdFeedInfo"，实测 6 种 Any 组合只覆盖 1 种。
  // 现在按 AD_STRONG（AdResponseInfo / AdFeedInfo）双类型 + f3/f4 双字段号，
  // 与上游 Surge 方案对齐，覆盖 6/6。
  function adBlock(b, k) {
    return k.some(x => (x.f === 3 || x.f === 4) && x.w === 2 && AD_STRONG.indexOf(anyName(b, x.vs, x.e)) >= 0);
  }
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
  const AD_VIP_LOADING = utf8("ad.viploading"), AD_PROMO_TEST = utf8("promotionTest");
  const PAY_GRADIENT_BTN = utf8("PayBgGradientTitleBtn"), VIP_ACT_ENTRY = utf8("VIPActivityEntry");
  const PROTO_CARD = utf8("Card");
  const TAB_KEY_NEEDLES = {
    smallvideo_entrance: utf8("smallvideo_entrance"),
    vip_entrance: utf8("vip_entrance"),
    member_entrance: utf8("member_entrance"),
    whole_ad_vip_entrance: utf8("whole_ad_vip_entrance"),
    goods_entrance: utf8("goods_entrance"),
  };
  function isAdElement(b, x, kids) {
    for (const k of kids) {
      // 2026-12-04 补：加 f3 / f4（Any 实际挂在这两个字段号上，Surge 原版就是 f3||f4）。
      // 原来只扫 f1/f2/f10，导致 { f1: blockId, f4: Any(AdFeedInfo) } 这种最常见的
      // 广告元素形态判不出来 —— 实测 isAdElement=false，但 adBlock=true。
      if (k.w !== 2 || (k.f !== 1 && k.f !== 2 && k.f !== 3 && k.f !== 4 && k.f !== 10)) continue;
      if (k.f === 10 && has("AdFeedInfo", k.vs, k.e) && wrapsAny(b, k)) return true;
      const t = anyName(b, k.vs, k.e);
      if (t && AD_ANY.indexOf(t) >= 0) return true;
      // 2026-12-04：LoadingConfig 不能无条件当广告（那是 r13 事故根因：首页白屏）。
      // 但 VIP 播放器的 loading 广告确实用它，判据是「同块出现 ptag=ad. 或 promotionTest 素材」。
      if (t === "LoadingConfig" && has("LoadingConfig", x.vs, x.e)) {
        if (find(b, AD_VIP_LOADING, x.vs, x.e) >= 0) return true;
        if (find(b, AD_PROMO_TEST, x.vs, x.e) >= 0) return true;
      }
    }
    const f1 = kids.find(k => k.f === 1 && k.w === 2), f2 = kids.find(k => k.f === 2 && k.w === 2);
    if (f1 && f2 && f2.e - f2.vs > 3 && f2.e - f2.vs < 64) {
      const t = ascii(b, f2.vs, f2.e), id = ascii(b, f1.vs, f1.e);
      if (t && id && DROP_MODULES.indexOf(t) >= 0 && /\.\d+\.\d+$/.test(id)) return true;
      // 2026-12-04：原正则 (^ad_|_ad_|_ad$) 太宽，会把 ad_config / ad_switch / ad_free
      // 这类"控制广告行为的配置"也删掉，删了反而广告变多。加白名单排除。
      // 同时补上上游的 ^mod_ad / adfeed$ 两个分支。
      if (t && id !== null && /^[a-z0-9_]+$/.test(t) && /(^ad_|_ad_|_ad$|^mod_ad(_|$)|adfeed$)/.test(t)
          && !/^(ad_config|ad_switch|ad_free|load_ad_switch|download_ad_config|feed_ad_flag)/.test(t)
          && (id === "" || /\.\d+\.\d+$/.test(id))) return true;
    }
    // 2026-12-04 修误伤：原来只要 f1 为空（匿名 wrapper）+ 子树含 AdFeedInfo + 路径命中，
    // 就把整个父元素删掉。实测「1 个广告模块 + 3 个正常视频」会连 3 个视频一起消失
    // （130B → 16B），这正是首页打不开的原因。
    // 现在：只有在「子树里没有任何真实内容」时才允许删父级。
    // 2026-12-04 修 bug：原来「有 f1 就 return false」把 AD_MODULE_IDS 分支变成死代码，
    // outerPaster（外贴广告）从"能删"退化成"完全不删"。
    // 正确逻辑：f1 是 AD_MODULE_IDS 白名单里的（本身就是广告模块 id）时仍要删。
    if ((!f1 || f1.e === f1.vs || AD_MODULE_IDS.indexOf(ascii(b, f1.vs, f1.e)) >= 0) && has("AdFeedInfo", x.vs, x.e) && adAtPath(b, kids)) {
      const f1name = f1 && f1.e > f1.vs ? ascii(b, f1.vs, f1.e) : "";
      // 具名元素默认不整块删，除非它就是 AD_MODULE_IDS 认的广告模块
      if (f1name && AD_MODULE_IDS.indexOf(f1name) < 0) return false;
      return adOnlyAtPath(b, kids);
    }
    const f6 = kids.find(k => k.f === 6 && k.w === 2);
    // 同上：去掉 FEED_MODULE_TAGS 这个在 9.04.90 IPA 里查不到证据的前置条件。
    // 但要补 f1 约束（原来没有，会重演 r13「一个广告带走整屏」的事故）：
    // 具名元素（f1 非空且不在白名单）一律不整块删，交给下级 clean 精确处理。
    if (f6 && has("AdFeedInfo", x.vs, x.e) && adOnlyAtPath(b, kids)) {
      const f1name = f1 && f1.e > f1.vs ? ascii(b, f1.vs, f1.e) : "";
      if (f1name && AD_MODULE_IDS.indexOf(f1name) < 0) return false;
      return true;
    }
    return false;
  }
  function isVipPayButton(b, x, kids) {
    const f1 = kids.find(k => k.f === 1 && k.w === 2);
    const name = f1 ? (ascii(b, f1.vs, f1.e) || text(b, f1.vs, f1.e) || "") : "";
    if (!/^(right_top|right)$/.test(name)) return false;
    return find(b, PAY_GRADIENT_BTN, x.vs, x.e) >= 0;
  }
  function isVipBarSection(b, x, kids) {
    if (find(b, VIP_ACT_ENTRY, x.vs, x.e) < 0) return false;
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
  function shouldDropTab(b, it, keyBytes, titles) {
    for (const kb of keyBytes) {
      if (find(b, kb, it.vs, it.e) >= 0) return true;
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
    const keyBytes = dropKeys.map(k => TAB_KEY_NEEDLES[k] || utf8(k));
    const edits = new Map();
    let dropped = 0;
    for (const it of vf) {
      if (it.w !== 2 || (it.f !== 1 && it.f !== 5 && it.f !== 6)) continue;
      if (shouldDropTab(b, it, keyBytes, dropTitles)) {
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

  // ===== VIP 会员页 · 精简（r32）=====
  // 1. MVL/getPage 响应（page_id=100140）：删除顶层 f3 中的 vip_coming_show（「即将上映/预约」）
  //    与 h5cell（VipH5Card -> exclusive-center 权益/等级/积分商城 H5 营销区）；
  //    today（vip_today）仅在开启 HideVipToday 时移除，避免 page_offset=0 返回 0 模块导致顶部白块与闪退；
  //    calendar_date（含 f8 预约配置、日期卡/月份卡片单）与 story（我的会员故事）完整保留。
  // 2. IDCardJ 响应（VIPAreaChannelUN/IDCardJ）：删顶层 f5「小助理」与头卡内
  //    「开JUMP卡去现场」按钮（ad.channel.userinfo.vip）。
  let VIP_MODS;
  function vipMods() {
    return VIP_MODS || (VIP_MODS = {
      coming: utf8("vip_coming_show"),
      today: utf8("vip_today"),
      h5: utf8("VipH5Card"),
      exc: utf8("exclusive-center"),
      idCard: utf8("VIPBenefitsHeadInfoCard"),
      jump: utf8("ad.channel.userinfo.vip"),
      aiEnt: utf8("ai_entrance"),
      aiPtag: utf8("ad.channel.ai"),
    });
  }
  function dropVipMods(buf) {
    const v = vipMods();
    const hasComing = buf && find(buf, v.coming, 0, buf.length) >= 0;
    const hasToday = argEnabled("HideVipToday") && buf && find(buf, v.today, 0, buf.length) >= 0;
    const hasH5 = buf && find(buf, v.h5, 0, buf.length) >= 0 && find(buf, v.exc, 0, buf.length) >= 0;
    if (!hasComing && !hasToday && !hasH5) return buf;
    const vt = parse(buf, 0, buf.length);
    if (!vt) return buf;
    const ve = new Map();
    for (const x of vt) {
      if (x.f !== 3 || x.w !== 2) continue;
      if (hasComing && find(buf, v.coming, x.vs, x.e) >= 0 && find(buf, TYPE, x.vs, x.e) >= 0 && find(buf, PROTO_CARD, x.vs, x.e) >= 0) {
        ve.set(x, DROP);
        continue;
      }
      const needToday = hasToday && find(buf, v.today, x.vs, x.e) >= 0;
      const needH5 = hasH5 && find(buf, v.h5, x.vs, x.e) >= 0 && find(buf, v.exc, x.vs, x.e) >= 0;
      if (!needToday && !needH5) continue;
      const mk = parse(buf, x.vs, x.e);
      const f1 = mk && mk.find(k => k.f === 1 && k.w === 2);
      const modName = f1 ? ascii(buf, f1.vs, f1.e) : null;
      if ((needToday && modName === "today") || (needH5 && modName === "h5cell")) {
        ve.set(x, DROP);
      }
    }
    return ve.size ? (rebuild(buf, 0, buf.length, vt, ve) || buf) : buf;
  }
  function stripJumpInCard(b, x) {
    // 递归定位 VIPBenefitsHeadInfoCard Any 的 f2 负载，删除其中的 f4（开JUMP卡去现场）
    const v = vipMods();
    const name = anyName(b, x.vs, x.e);
    if (name === "VIPBenefitsHeadInfoCard") {
      const rest = parse(b, ANYV, x.e);
      const f2 = rest && rest.find(z => z.f === 2 && z.w === 2);
      if (!f2) return null;
      const f2k = parse(b, f2.vs, f2.e);
      if (!f2k) return null;
      const fe = new Map();
      for (const z of f2k) {
        if (z.f === 4 && z.w === 2 && find(b, v.jump, z.vs, z.e) >= 0) fe.set(z, DROP);
      }
      if (!fe.size) return null;
      const nf2 = rebuild(b, f2.vs, f2.e, f2k, fe);
      if (!nf2) return null;
      return lenField(x.f, concat([b.subarray(x.vs, f2.s), lenField(2, nf2), b.subarray(f2.e, x.e)]));
    }
    const kids = parse(b, x.vs, x.e);
    if (!kids) return null;
    const edits = new Map();
    for (const k of kids) {
      if (k.w !== 2 || find(b, v.idCard, k.vs, k.e) < 0) continue;
      const r = stripJumpInCard(b, k);
      if (r) edits.set(k, r);
    }
    if (!edits.size) return null;
    const nb = rebuild(b, x.vs, x.e, kids, edits);
    return nb ? lenField(x.f, nb) : null;
  }
  function vipIdCardFix(buf) {
    const v = vipMods();
    if (!buf || find(buf, v.idCard, 0, buf.length) < 0) return buf;
    const vt = parse(buf, 0, buf.length);
    if (!vt) return buf;
    const ve = new Map();
    for (const x of vt) {
      if (x.w !== 2) continue;
      if (x.f === 5 && find(buf, v.aiEnt, x.vs, x.e) >= 0 && find(buf, v.aiPtag, x.vs, x.e) >= 0) {
        ve.set(x, DROP);
        continue;
      }
      if (x.f === 1 && find(buf, v.idCard, x.vs, x.e) >= 0 && find(buf, v.jump, x.vs, x.e) >= 0) {
        const r = stripJumpInCard(buf, x);
        if (r) ve.set(x, r);
      }
    }
    return ve.size ? (rebuild(buf, 0, buf.length, vt, ve) || buf) : buf;
  }

  // ===== 底栏频道 tab 精简（r33，9.04.66 KMM 新架构）=====
  // 9.04.66 底栏 tab 不再由 GetTabListRsp / simple_mode_config 控制，改由
  // PBChannelListResponse（i.video.qq.com，40700B）的频道列表渲染。
  // 结构：顶层 f1 → f2 → f1 → f15 → f2（频道项列表），每个频道项是 f1，
  //   频道项内 f1=str(title)、f2=str(channelId)。
  // 用户要删「短视频」(channelId=120121)。好物是 vmall H5 独立 tab，不走这里。
  const DROP_CHANNEL_IDS = ["120121"];  // 短视频
  function dropChannelTab(buf) {
    if (!buf) return buf;
    const target = DROP_CHANNEL_IDS.some(id => find(buf, utf8(id), 0, buf.length) >= 0);
    if (!target) return buf;
    const top = parse(buf, 0, buf.length);
    if (!top) return buf;
    const edits = new Map();
    for (const x of top) {
      if (x.f !== 1 || x.w !== 2) continue;   // PBChannelListResponse 的主体
      const k1 = parse(buf, x.vs, x.e);
      if (!k1) continue;
      const f2 = k1.find(k => k.f === 2 && k.w === 2);
      if (!f2) continue;
      const k2 = parse(buf, f2.vs, f2.e);
      if (!k2) continue;
      const f1b = k2.find(k => k.f === 1 && k.w === 2);
      if (!f1b) continue;
      const k1b = parse(buf, f1b.vs, f1b.e);
      if (!k1b) continue;
      const f15 = k1b.find(k => k.f === 15 && k.w === 2);
      if (!f15) continue;
      const k15 = parse(buf, f15.vs, f15.e);
      if (!k15) continue;
      const f2c = k15.find(k => k.f === 2 && k.w === 2);
      if (!f2c) continue;
      const chans = parse(buf, f2c.vs, f2c.e);
      if (!chans) continue;

      const chanEdits = new Map();
      for (const ch of chans) {
        if (ch.f !== 1 || ch.w !== 2) continue;
        const ck = parse(buf, ch.vs, ch.e);
        if (!ck) continue;
        const cid = ck.find(k => k.f === 2 && k.w === 2);
        if (!cid) continue;
        const idStr = text(buf, cid.vs, cid.e);
        if (idStr && DROP_CHANNEL_IDS.indexOf(idStr) >= 0) chanEdits.set(ch, DROP);
      }
      if (!chanEdits.size) continue;
      const nlist = rebuild(buf, f2c.vs, f2c.e, chans, chanEdits);
      if (!nlist) continue;
      // 逐层回写
      const e15 = new Map(); e15.set(f2c, lenField(2, nlist));
      const n15 = rebuild(buf, f15.vs, f15.e, k15, e15);
      const e1b = new Map(); e1b.set(f15, lenField(15, n15));
      const n1b = rebuild(buf, f1b.vs, f1b.e, k1b, e1b);
      const e2 = new Map(); e2.set(f1b, lenField(1, n1b));
      const n2 = rebuild(buf, f2.vs, f2.e, k2, e2);
      const e1 = new Map(); e1.set(f2, lenField(2, n2));
      const n1 = rebuild(buf, x.vs, x.e, k1, e1);
      edits.set(x, lenField(1, n1));
    }
    return edits.size ? (rebuild(buf, 0, buf.length, top, edits) || buf) : buf;
  }

  function transform(b, s, e) {
    const top = parse(b, s, e);
    if (!top) return null;
    const edits = new Map();
    // 2026-12-04 修误伤：原来 teenager 分支直接 `for (x of top) if (x.f===1) DROP` 然后 return，
    // 两个问题：① f1 往往是真实播放数据（实测 78B 里 video_list 被整块删）
    //           ② 提前 return 导致同一条响应里其它广告全漏杀
    // 现在只删 f7（弹窗控制本身），f1 一律不动，且不 return，继续走后面的 clean。
    if (has("teenager_popup_ctrl", s, e)) {
      const isCtrl = top.some(x => {
        if (x.f !== 7 || x.w !== 2) return false;
        const k = parse(b, x.vs, x.e), v = k && k.find(z => z.f === 2 && z.w === 2);
        return !!v && ascii(b, v.vs, v.e) === "teenager_popup_ctrl";
      });
      if (isCtrl) {
        for (const x of top) if (x.f === 7) edits.set(x, DROP);
      }
    }
    if (find(b, PC_PAGE, s, e) >= 0) {
      const f5 = top.find(x => x.f === 5 && x.w === 2 && find(b, PC_PAGE, x.vs, x.e) >= 0);
      if (f5) {
        for (const x of top) if (x.w === 2 && x !== f5 && find(b, AD_FEED, x.vs, x.e) >= 0) edits.set(x, DROP);
        // 补 f5 内部的清理（对方脚本有这两行，我们原来漏了，导致 PC 页面 f5 内的广告残留）
        const cf5 = clean(b, f5.vs, f5.e, 1);
        if (cf5) edits.set(f5, lenField(5, cf5));
      }
    }
    const vm = vipMods();
    const dropToday = argEnabled("HideVipToday") && find(b, vm.today, s, e) >= 0;
    const hasVipMod = find(b, vm.coming, s, e) >= 0 || dropToday || (find(b, vm.h5, s, e) >= 0 && find(b, vm.exc, s, e) >= 0);
    const hasVipCard = find(b, vm.idCard, s, e) >= 0;
    const hasChannelTab = DROP_CHANNEL_IDS.some(id => find(b, utf8(id), s, e) >= 0);
    const rest = clean(b, s, e, 0);
    const applyVip = (buf) => {
      if (!hasVipMod && !hasVipCard && !hasChannelTab) return buf;
      const orig = buf || b.subarray(s, e);
      let cur = orig;
      if (hasVipMod) cur = dropVipMods(cur);
      if (hasVipCard) cur = vipIdCardFix(cur);
      if (hasChannelTab) cur = dropChannelTab(cur);
      return cur === orig ? buf : cur;
    };
    if (!edits.size) return applyVip(rest);
    if (!rest) return applyVip(rebuild(b, s, e, top, edits));
    // rest 是 body 段（不含帧头），parse 它自己的顶层
    const restTop = parse(rest, 0, rest.length);
    if (!restTop) return applyVip(rebuild(b, s, e, top, edits));
    if (restTop.length !== top.length) {
      // clean 删了顶层字段 → edits 的下标定位失效。
      // 此时不能直接用 rest（会漏掉 teenager 的 f7 删除），也不能用 edits
      // （会把广告放回去）。改为：在 rest 上按「字段语义」重新找一次要删的目标。
      const fin2 = new Map();
      // 只要原始 edits 里有「删 f7」的意图，就在 rest 上也删 f7
      const wantsDropF7 = Array.from(edits.keys()).some(k => k.f === 7 && edits.get(k) === DROP);
      if (wantsDropF7) {
        for (const x of restTop) if (x.f === 7) fin2.set(x, DROP);
      }
      if (!fin2.size) return applyVip(rest);
      return applyVip(rebuild(rest, 0, rest.length, restTop, fin2));
    }
    // 顶层字段个数一致 → 按下标一一对应（clean 不删顶层字段，只改值）
    const fin = new Map();
    let drift = false;
    for (let i = 0; i < top.length; i++) {
      const src = top[i], dst = restTop[i];
      if (src.f !== dst.f || src.w !== dst.w) { drift = true; break; }
      if (edits.has(src)) fin.set(dst, edits.get(src));
    }
    // 结构漂移时不放弃，退化成在 rest 上继续（VIP 精简仍要执行）。
    const base = drift ? rest : (fin.size ? rebuild(rest, 0, rest.length, restTop, fin) : rest);
    return applyVip(base);
  }

  function trpcFrame(u8) {
    if (u8.length < 16 || u8[0] !== 0x09 || u8[1] !== 0x30) return null;
    const total = u32(u8, 4), hl = (u8[8] << 8) | u8[9];
    if (total !== u8.length || 16 + hl > total) return null;
    return { hs: 16, he: 16 + hl };
  }
  function onTrpcResponse(raw) {
    let u8 = raw, gz = false;
    if (u8[0] === 0x1f && u8[1] === 0x8b) { u8 = gunzip(u8); gz = true; }
    const fr = trpcFrame(u8);
    if (!fr) return null;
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
  function loonMain() {
    const url = (typeof $request !== "undefined" && $request && $request.url) || "";
    const host = (url.split("/")[2] || "").split(":")[0];
    const isResp = typeof $response !== "undefined" && $response !== null;
    try {
      if (!isResp || (host !== "i.video.qq.com" && host !== "pre.video.qq.com")) {
        $done({});
        return;
      }
      const b = pickBytes($response);
      const inputGzip = isGzip(b);
      if (!b && host === "i.video.qq.com") {
        // 只在关键域打，避免刷屏。看到这条说明拿到了无法解析的 body 形态。
        console.log("[txvideo] body unusable, bb=" + Object.prototype.toString.call($response.bodyBytes) + " b=" + Object.prototype.toString.call($response.body));
      }
      const r = b && b.length ? onTrpcResponse(b) : null;
      $done(r ? binaryResult(r, $response.headers, inputGzip) : {});
    } catch (e) {
      console.log("txvideo-loon: " + e);
      $done({});
    }
  }
  loonMain();
})();
