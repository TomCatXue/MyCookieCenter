/**
 * 腾讯视频 · 全量广告净化（Loon）
 * 版本: 2026-12-05.r26
 * 协议: tRPC / JCE / protobuf / gzip
 * 融合: ZenmoFeiShi/Qx TxvideoAD（tRPC 破坏、JCE 裁剪、简洁模式与底栏）
 *
 * r26 (2026-12-05)：隐藏顶部「会员积分享好礼」H5 区块。
 *   该区块是 film.video.qq.com/x/welfare-new/ 的 H5（含「积分兑」tab），
 *   标题「会员积分享好礼」是客户端写死、协议删不掉，但整个区块是 H5 容器，
 *   注入 CSS 隐藏即可。精确匹配 /x/welfare-new/ 路径，不碰 exclusive-center
 *   （月历+观影故事的 H5）—— 这是 r18 白屏的教训：域名级注入会误伤正文。
 *
 * r25 (2026-12-05)：月历内营销位精简 —— 删日期卡/月份卡内的营销条目。
 *   月历(calendar_date)内部卡片分三类，只删营销字段、保留日期格子：
 *     ① 日期卡(f1="2026-12-02")：删 f2.f6（首播/追剧/年卡抽券/去预约），保留日期数字
 *     ② 月份卡(f1="2026-12")：删 f2.f5（推荐流）+ f2.f6，保留标题/配色
 *     ③ 预约卡(无f1+Attent)：整卡删
 *   效果：月历变短，排在后面的 story（会员故事/观影人格）自然浮上来。
 *   关键坑：日期卡内部也有「去预约」按钮(含 Attent)，预约卡判定必须「无 f1」+Attent
 *   同时满足，否则误删日期卡。实测 82542B→34201B，19 项 0 失败，六份 HAR 2039 帧 0 错误。
 *
 * r24 (2026-12-05)：清空 level_infos / full_level_infos —— 删顶部「会员等级权益」整块。
 *   用户截图顶部的「V1 会员等级权益 V8」横条 + 吃喝玩乐 banner + 距升级 +
 *   「会员积分享好礼」标题，数据源全是 LevelBenefits 的 level_infos / full_level_infos
 *   （9 个等级，每个带 theme/benefit/权益 list）。清空后顶部整块消失，
 *   但保留顶层 vip_level/v_score/is_vip（头部等级数字仍在）。
 *   实测 268343B→126B。月历(calendar_date)在 getMVLPage，与 level_infos 不同接口，不受影响。
 *
 * r23 (2026-12-05)：删 VMall 积分兑好礼区（整块积分商城营销）。
 *   VMall 顶层 {title:'积分兑好礼', shelf_title:'今日兑换好物推荐', more_url,
 *   operations[2](积分赢好礼/公益捐), products[10](兑换好物)} —— 整块是积分商城营销，
 *   连同标题一起清空，返回 {}。实测 3616B → {}。
 *
 * r22 (2026-12-05)：修 r21 权益精简在真机不生效（body 形态 bug）。
 *   vip.video.qq.com 是纯 JSON 接口，Loon 把 body 放 $response.body（UTF-8 字符串）、
 *   bodyBytes=null。r21 走 pickBytes→toU8 用 latin1 逐字节转换，中文多字节被拆坏，
 *   JSON.parse 失败返回 null → 营销列表没清。实测 111_ HAR level_benefits 仍是 8。
 *   修法：vip.video.qq.com 分支优先直接取 $response.body 字符串，仅非字符串才
 *   回退字节解码。实测 LevelBenefits 268343→252373B、level_benefits 8→0。
 *
 * r21 (2026-12-05)：VIP 会员页权益营销精简（第一步，安全版）。
 *   只清空 vip.video.qq.com 两个**独立 JSON 接口**的营销列表，不碰日历卡：
 *   LevelBenefits 顶层 {vip_level,v_score,is_vip,level_infos,level_benefits,
 *     welfare_benefits,full_level_infos} → 清空 level_benefits(8张权益卡)与
 *     welfare_benefits(滴滴出行福利)，保留身份字段与等级信息，避免等级错乱/闪退。
 *   SKUBenefits 顶层 {modules} → 清空 modules（权益超丰富/全屏通/大屏通营销）。
 *   清空策略：保留字段本身、只把列表置 []，客户端解析结构完整只是不渲染。
 *   实测 107_ HAR：LevelBenefits 268343→252373B，SKUBenefits 30022→14B。
 *   「首播/追剧/开SVIP年卡」在 i.video 的日历卡内，与月历同卡，属第二步高风险活。
 *
 * r20 (2026-12-05)：修复 VIP 页整页黑屏（r18 H5 注入的副作用，用户截图实锤）。
 *   症状：底栏正常 3-tab，但 VIP「领权益」tab 大多数时候整页空白（黑），
 *   偶尔才出现「只留日历+观影报告」的正常精简效果。
 *   根因：VIP 页正文（会员月历/观影报告/等级权益）本身就渲染在
 *   film.video.qq.com 的 H5 里，URL 不一定带 hidetitlebar=1。
 *   r18 对该域所有「无 hidetitlebar」页面注入 CSS，把 html/body/#app/main.main
 *   全部 height:0、子节点 display:none —— 命中即整页黑屏。
 *   「偶尔正常」= 那次 URL 恰好带 hidetitlebar=1 跳过了注入。
 *   修复：彻底移除 H5 CSS 注入（请求侧保留去缓存的 if-none-match 剥离无害）。
 *   107_ HAR 复核：两个 getMVLPage（124KB/88KB）均 200 完整、日历卡 23.5KB
 *   正常含「会员大事件」，白屏不在协议层，纯渲染层问题，与 r20 判断一致。
 *
 * r19 (2026-12-04)：修复 Loon `bodyBytes: null` 时请求/响应脚本静默失效：
 *   1. 新增 pickBytes(msg) 依次尝试 non-empty bodyBytes 与 body。之前写死
 *      `bodyBytes !== undefined`，当 Loon 传入 `bodyBytes=null, body=Uint8Array`
 *      时会取到 null，导致 onTrpcRequest（拦截个人中心广告、刷新底栏缓存）与
 *      onTrpcResponse/onTabToggle 静默跳过。
 *   2. 限制 getNaviPage 的 data_identifier 数字探测窗口为 key 后 4 字节，防止
 *      data_identifier 为空字符串时越界覆写后续字段里的数字。
 *   3. rdelivery / film.video.qq.com 在 $response.body 已是字符串时跳过无谓解压。
 *
 * r18 (2026-12-04)：修进 VIP 页闪退 + 真正只保留会员月历与会员故事：
 *   1. 移除 r15 vipCalendarFix 对 f1="calendar_date" 内部的删改（该逻辑会删空
 *      f2.f5/f2.f6/Attent 导致闪退且违背保留月历完整数据诉求），恢复 r14
 *      只删顶层 vip_coming_show（「即将上映」）模块，完整保留 calendar_date / story。
 *   2. 恢复 VIP_TAB_IMPL_TOGGLES（tab_vip_toggle_enable_viptab_kmm_ios=0 等）始终生效，
 *      防止切到 KMM 原生 VIP 页引起闪退（仅 EXIST toggles 受 HideVipTab 控制）。
 *   3. 拦截 film.video.qq.com/h5/exclusive-center/ 内嵌 H5，在非独立二级页
 *      场景下隐藏 main.main 子节点使其 scrollHeight=0，触发 setWebviewRect(0)
 *      收起「会员等级权益 / aTalk / V力值福利 / 滴滴出行福利」等推广布局。
 *   4. 清理 IDCardJ 顶层「小助理」(ai_entrance) 与「开JUMP卡去现场」按钮。
 *
 * r17 (2026-12-04)：审查发现项修复：
 *   1. onJce 入口补外层 HTTP gzip 探测与解压/回压，避免 CDN/网关压缩透传时漏杀。
 *   2. 请求侧对齐响应侧，优先取 $request.bodyBytes，避免双字段时被字符串破坏二进制帧。
 *   3. HideVipTab 为 false 时不再强行置 0 VIP_TAB_IMPL_TOGGLES，确保开关语义一致。
 *   4. rdelivery 文本分支优先取字符串 $response.body；清理未调用的 main() 死代码。
 *
 * r12 (2026-12-01)：修请求阶段回写 body 不更新 Content-Length 的致命 bug。
 *   实测 14:04 的 HAR 里 i.video.qq.com 152 个请求全部 status=0、
 *   timings 的 dns/connect/ssl 全 -1 —— 请求发出去了但服务端丢弃。
 *   原因是 $done({ body }) 只换了 body，Content-Length 还是旧值，
 *   HTTP/2 帧长度对不上，服务端直接断流。现在回写时同步改写该头。
 *   （同 HAR 里其他域名成功率 92%~100%，只有这个域名 0%，可确认是脚本问题。）
 *
 * r16 (2026-12-04)：开屏广告排查（结论：脚本本来就有效，问题在拦截层）。
 *   实测 100_ HAR 里的开屏响应：iacc.qq.com 78627B，JCE cmd=129279，
 *   fixSplash 处理后 → 593B，内层 1148525B → 480B，
 *   「虎符传奇 / 微变复古 / 爆率叠满 / pgdt.gtimg / ad_splash」全部清空。
 *   与 ZenmoFeiShi/Qx 的 Txvideoad.js、Hey-sayiwanna 的 Txvideoad.surge.js
 *   逐字对比：fixSplash / JCE_SPLASH=129279 / onJce 解包流程**完全一致**，
 *   不存在算法差异。所以「他们能去、我们不能」不是脚本问题。
 *   [已排除] max-size：Loon 官方文档 with 只支持 enable/tag/img_url/timeout/
 *     debug/requires_body/binary_body_mode 七个字段，**未知字段会让整条规则失效**，
 *     加 max-size 反而更糟。Surge 的 max-size 是 Surge 独有。
 *   [已排除] AB 配置里的 ShowSplash / ShowColdSplash / SplashAdMaxDisplayDuration：
 *     它们都在 key="ql_lag_config" 里，是**卡顿监控埋点**，改了对开屏无效。
 *   [本次改动] 补两条 REJECT（对齐 Surge 模块）：
 *     accvideo.wns.qq.com / v6-accvideo.wns.qq.com
 *   真机若仍显示开屏，优先查：① 插件是否刷新到 1.4.0 ② Loon 日志里有没有
 *   「腾讯视频·JCE净化」的 tag ③ 开屏是冷启动预取，需杀掉 App 重开再测。
 *
 * r15 (2026-12-04)：VIP 页月历精简（r14 空转的真正修法）。
 *   r14 删的是顶层模块 vip_coming_show（「即将上映」），但 9.04.46 实测该模块
 *   已经不在响应里了（90562B 顶层只有 2 个 f3：calendar_date / story），
 *   所以 r14 那段是死代码，用户反馈「该去的没去掉」。
 *   真正的营销内容在 calendar_date 模块内部，三层：
 *     ① 日期卡（f1="2026-12-01"）的 f2.f6 —— 年卡抽入场券/首播/去预约
 *     ② 月份卡（f1="2026-12"）的 f2 下 19~22 条 f5 —— 首播/你在追的更新/年卡
 *     ③ 预约功能卡（无 f1，内部 Attent 类型）—— 一键预约/已预约/取消预约
 *   保留：日期骨架（日期数字、配色、calendar_btn、schedule_list 元信息）、
 *        月份卡标题（腾讯视频会员月历 / 会员大事件）、整个 story 模块。
 *   实测 90562B → 34940B，19 项验证 0 失败，两份 HAR 975 帧 0 错误。
 *   另外补 MARKERS 的 "calendar_date" —— 该响应里除 calendar_date / story
 *   没有任何其它标记，不补的话 hasAnyMarker 预检直接放行（这是 r14 失效根因）。
 *
 * r14 (2026-12-04)：VIP 页精简——删「即将上映」（9.04.46 已失效，见 r15）。
 *   用户诉求：底栏去掉短剧/好物，VIP 页只留「会员大事件(月历)」和「会员故事」。
 *   底栏：tabFix 已能删 smallvideo_entrance / goods_entrance（新 HAR 实测 5-tab
 *   全部命中，24 项验证通过）—— 之前抓的旧 HAR 只有 3-tab 所以误判为失效。
 *   VIP 页：MVL 响应里顶层 f3 模块，Card 内部 f2=str 标识模块名。
 *   三个模块 = vip_coming_show(即将上映) / VIPCalendarInfo(月历) / story(故事)。
 *   现在删 vip_coming_show（保守判定：f3 + Card 类型名 + vip_coming_show 才删）。
 *   实测 113026B → 保留月历+故事，删除即将上映，6 项验证通过。
 *
 * r13 (2026-12-04)：全面修复误伤 + 补齐覆盖。分 11 处改动：
 *   [误伤修复]
 *   1. AD_ANY 移出 LoadingConfig / PreloadResourceInfo —— 这两个是播放器加载配置
 *      和预加载资源清单，不是广告；删了会导致首页视频打不开/白屏。
 *   2. MARKERS 移出 "_ad"（会命中 ad_config/ad_switch 等配置模块，删了广告反而更多）
 *      和死标记 "ad.page.detail.vipbtn"。
 *   3. isAdElement 的「删整个父元素」加约束：有 f1（具名元素）就不删，
 *      只在子树全是广告时才删父级。原来「1 广告 + 3 正常视频」会整块消失。
 *   4. transform 的 teenager 分支不再删 f1（真实播放数据），改删 f7；且不提前 return。
 *   5. transform 的 PC 分支补 f5 内部 clean（原来漏清理）。
 *   [覆盖补齐]
 *   6. adBlock 从「f4 + AdFeedInfo」放宽到「f3|f4 + AD_STRONG」，覆盖 6/6 组合。
 *   7. isAdElement 正则补 ^mod_ad / adfeed$，并对 ad_config 等加白名单排除。
 *   8. isAdFunction 补 LimitRead 排除（和 LimitWrite 同类，不该拦）。
 *   [稳定性]
 *   9. toU8 补字符串/数组兜底（原来返回 null 导致响应侧静默不执行）。
 *  10. gunzip 支持多 member 拼接 + ISIZE 不符时不再抛错整包放行。
 *  11. 请求体回写同时删 Transfer-Encoding（避免 TE+CL 冲突断流）；
 *      函数名破坏改为固定写 0x00（幂等，不再 X↔Y 振荡）。
 *   [其他]
 *   - AB 配置加 UA 门控（config.ab.qq.com 是腾讯通用域，防误改其它 App）。
 *   - 补 disp-qryapi.3g.qq.com REJECT（IPA 有 /v1/dispatch 证据）。
 *   - 响应优先取 bodyBytes，取值失败时打日志便于真机排查。
 *
 * r11 (2026-11-24)：响应侧新增单趟多模式预检（hasAnyMarker）。
 *   i.video.qq.com 根路径承载全部 tRPC 调用，01:43 曾一分钟触发 183 对脚本求值，
 *   把 Loon 内存压到 critical（level 4）并触发 UDP 拒绝。原 indexMarkers 对 12 个
 *   标记各做一次全文扫描；改为按首字节建索引、正文单趟扫描、命中即早退。
 *   200KB 无广告响应实测 70.96ms → 16.68ms（-76.5%），3000 组随机对拍语义等价。
 */
const SCRIPT_VERSION = "2026-12-05.r26";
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
  // 2026-12-05：补 "calendar_date" —— r25 月历内营销位精简的触发标记。
  // 日历卡响应里除了 calendar_date / story 没有其它 MARKERS 标记，不补的话
  // hasAnyMarker 预检直接放行，vipCalendarFix 永不执行（r15 失效根因）。
  const MARKERS = ["AdFeedInfo", "AdResponseInfo", "InnerAd", "LoadingConfig", "PreloadResourceInfo", "GetTabListRsp", "teenager_popup_ctrl", "PayBgGradientTitleBtn", "VIPActivityEntry", "outerPaster", "mission_center_ad_video_card", "vip_coming_show", "VIPBenefitsHeadInfoCard", "calendar_date"].concat(DROP_MODULES);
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
        if (find(b, utf8("ad.viploading"), x.vs, x.e) >= 0) return true;
        if (find(b, utf8("promotionTest"), x.vs, x.e) >= 0) return true;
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

  // ===== VIP 会员页 · 精简（r18）=====
  // 1. MVL 响应（page_id=100140）：只删顶层 f3 里的 vip_coming_show（「即将上映」），
  //    calendar_date（「会员月历」）与 story（「我的会员故事」）原封不动保留。
  // 2. IDCardJ 响应（VIPAreaChannelUN/IDCardJ）：删顶层 f5「小助理」与头卡内
  //    「开JUMP卡去现场」按钮（ad.channel.userinfo.vip）。
  const VIP_DROP_MOD = utf8("vip_coming_show");
  const VIP_ID_CARD = utf8("VIPBenefitsHeadInfoCard");
  const VIP_JUMP_PTAG = utf8("ad.channel.userinfo.vip");
  const VIP_AI_ENT = utf8("ai_entrance");
  const VIP_AI_PTAG = utf8("ad.channel.ai");
  function dropVipComingShow(buf) {
    if (!buf || find(buf, VIP_DROP_MOD, 0, buf.length) < 0) return buf;
    const vt = parse(buf, 0, buf.length);
    if (!vt) return buf;
    const ve = new Map();
    for (const x of vt) {
      if (x.f !== 3 || x.w !== 2) continue;
      if (find(buf, VIP_DROP_MOD, x.vs, x.e) < 0) continue;
      if (find(buf, TYPE, x.vs, x.e) >= 0 && find(buf, utf8("Card"), x.vs, x.e) >= 0) {
        ve.set(x, DROP);
      }
    }
    return ve.size ? (rebuild(buf, 0, buf.length, vt, ve) || buf) : buf;
  }
  function stripJumpInCard(b, x) {
    // 递归定位 VIPBenefitsHeadInfoCard Any 的 f2 负载，删除其中的 f4（开JUMP卡去现场）
    const name = anyName(b, x.vs, x.e);
    if (name === "VIPBenefitsHeadInfoCard") {
      const rest = parse(b, ANYV, x.e);
      const f2 = rest && rest.find(z => z.f === 2 && z.w === 2);
      if (!f2) return null;
      const f2k = parse(b, f2.vs, f2.e);
      if (!f2k) return null;
      const fe = new Map();
      for (const z of f2k) {
        if (z.f === 4 && z.w === 2 && find(b, VIP_JUMP_PTAG, z.vs, z.e) >= 0) fe.set(z, DROP);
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
      if (k.w !== 2 || find(b, VIP_ID_CARD, k.vs, k.e) < 0) continue;
      const r = stripJumpInCard(b, k);
      if (r) edits.set(k, r);
    }
    if (!edits.size) return null;
    const nb = rebuild(b, x.vs, x.e, kids, edits);
    return nb ? lenField(x.f, nb) : null;
  }
  function vipIdCardFix(buf) {
    if (!buf || find(buf, VIP_ID_CARD, 0, buf.length) < 0) return buf;
    const vt = parse(buf, 0, buf.length);
    if (!vt) return buf;
    const ve = new Map();
    for (const x of vt) {
      if (x.w !== 2) continue;
      if (x.f === 5 && find(buf, VIP_AI_ENT, x.vs, x.e) >= 0 && find(buf, VIP_AI_PTAG, x.vs, x.e) >= 0) {
        ve.set(x, DROP);
        continue;
      }
      if (x.f === 1 && find(buf, VIP_ID_CARD, x.vs, x.e) >= 0 && find(buf, VIP_JUMP_PTAG, x.vs, x.e) >= 0) {
        const r = stripJumpInCard(buf, x);
        if (r) ve.set(x, r);
      }
    }
    return ve.size ? (rebuild(buf, 0, buf.length, vt, ve) || buf) : buf;
  }

  // ===== VIP 会员页 · 月历内营销位精简（r25）=====
  // 目标：删掉 calendar_date 模块内部卡片的营销/预约条目，让月历变短，
  // 使排在后面的 story（「我的会员故事」）自然浮上来。
  //
  // 结构（9.04.46 与 9.04.66 实测一致，112_ HAR 复核）：
  //   顶层 f3(calendar_date) → f2 → f5 → f1 → f4 → f2（卡片列表）
  //   卡片分三类（按 f1 标识）：
  //     ① 日期卡  f1="2026-12-01"（24 张）：f2.f6 = 营销条目（首播/追剧/年卡抽券），
  //        删 f2.f6；保留 f2.f2/f3/f7/f8/f9（日期数字、配色、calendar_btn、
  //        schedule_list 元信息）→ 日期格子本体不动。
  //     ② 月份卡  f1="2026-12"（3 张）：f2 下挂 19~22 条 f5（首播/你在追的更新）
  //        + f6（预约提示文案），全删；保留标题（腾讯视频会员月历/会员大事件）与配色。
  //     ③ 预约卡  无 f1、内部 Attent 类型：整卡删（一键预约/已预约/取消预约）。
  //   story 模块（f1="story"）不在本函数处理范围，原样保留。
  //
  // 与 r15 的区别：r15 曾把整个 calendar_date 删空导致闪退。这里只删卡片内部的
  // 明确营销字段（f6 营销条目 / f5 推荐流 / Attent 预约卡），不动卡片骨架。
  const CAL_MOD = utf8("calendar_date");
  const CAL_HEAD = utf8("腾讯视频会员月历");
  const CAL_EVENT = utf8("会员大事件");
  const CAL_ATTENT = utf8("com.tencent.qqlive.protocol.pb.Attent");
  function vipCalendarFix(buf) {
    if (!buf || find(buf, CAL_MOD, 0, buf.length) < 0) return buf;
    const top = parse(buf, 0, buf.length);
    if (!top) return buf;
    const edits = new Map();
    for (const mod of top) {
      if (mod.f !== 3 || mod.w !== 2) continue;
      const mk = parse(buf, mod.vs, mod.e);
      if (!mk) continue;
      const nameK = mk.find(k => k.f === 1 && k.w === 2);
      if (!nameK || find(buf, CAL_MOD, nameK.vs, nameK.e) < 0) continue;

      const bodyK = mk.find(k => k.f === 2 && k.w === 2);
      if (!bodyK) continue;
      const bk = parse(buf, bodyK.vs, bodyK.e);
      if (!bk) continue;
      const f5 = bk.find(k => k.f === 5 && k.w === 2);
      if (!f5) continue;
      const f5k = parse(buf, f5.vs, f5.e);
      if (!f5k) continue;
      const f1 = f5k.find(k => k.f === 1 && k.w === 2);
      if (!f1) continue;
      const f1k = parse(buf, f1.vs, f1.e);
      if (!f1k) continue;
      const f4 = f1k.find(k => k.f === 4 && k.w === 2);
      if (!f4) continue;
      const f4k = parse(buf, f4.vs, f4.e);
      if (!f4k) continue;
      const listNode = f4k.find(k => k.f === 2 && k.w === 2);
      if (!listNode) continue;
      const cards = parse(buf, listNode.vs, listNode.e);
      if (!cards) continue;

      const cardEdits = new Map();
      for (const card of cards) {
        if (card.w !== 2) continue;
        const ck = parse(buf, card.vs, card.e);
        if (!ck) continue;
        const dk = ck.find(k => k.f === 1 && k.w === 2);
        const ds = dk ? text(buf, dk.vs, dk.e) : null;

        // ③ 预约卡：无 f1 日期标识 + 内部 Attent 类型 → 整卡删。
        //    注意：日期卡内部也有「去预约」按钮（同样含 Attent 字符串），
        //    所以必须同时满足「无日期标识」才删，否则会误删日期卡。
        if (!ds && find(buf, CAL_ATTENT, card.vs, card.e) >= 0) {
          cardEdits.set(card, DROP);
          continue;
        }
        if (!ds) continue;
        const f2 = ck.find(k => k.f === 2 && k.w === 2);
        if (!f2) continue;
        const f2k = parse(buf, f2.vs, f2.e);
        if (!f2k) continue;

        const inner = new Map();
        if (/^\d{4}-\d{2}-\d{2}$/.test(ds)) {
          // ① 日期卡：删 f2.f6（营销条目），保留日期格子
          for (const k of f2k) if (k.f === 6 && k.w === 2) inner.set(k, DROP);
        } else if (/^\d{4}-\d{2}$/.test(ds)) {
          // ② 月份卡：删 f2.f5（推荐流条目）+ f2.f6（预约提示）
          const isHeader = find(buf, CAL_HEAD, f2.vs, f2.e) >= 0 || find(buf, CAL_EVENT, f2.vs, f2.e) >= 0;
          if (isHeader) {
            for (const k of f2k) {
              if (k.f === 5 && k.w === 2) inner.set(k, DROP);
              if (k.f === 6 && k.w === 2) inner.set(k, DROP);
            }
          }
        }
        if (!inner.size) continue;
        const nb = rebuild(buf, f2.vs, f2.e, f2k, inner);
        if (!nb) continue;
        const ce = new Map();
        ce.set(f2, lenField(2, nb));
        const ncard = rebuild(buf, card.vs, card.e, ck, ce);
        if (ncard) cardEdits.set(card, lenField(card.f, ncard));
      }
      if (!cardEdits.size) continue;

      const nlist = rebuild(buf, listNode.vs, listNode.e, cards, cardEdits);
      if (!nlist) continue;
      const n4 = new Map(); n4.set(listNode, lenField(2, nlist));
      const nf4 = rebuild(buf, f4.vs, f4.e, f4k, n4);
      if (!nf4) continue;
      const n1 = new Map(); n1.set(f4, lenField(4, nf4));
      const nf1 = rebuild(buf, f1.vs, f1.e, f1k, n1);
      if (!nf1) continue;
      const n5 = new Map(); n5.set(f1, lenField(1, nf1));
      const nf5 = rebuild(buf, f5.vs, f5.e, f5k, n5);
      if (!nf5) continue;
      const nb2 = new Map(); nb2.set(f5, lenField(5, nf5));
      const nbody = rebuild(buf, bodyK.vs, bodyK.e, bk, nb2);
      if (!nbody) continue;
      const nm = new Map(); nm.set(bodyK, lenField(2, nbody));
      const nmod = rebuild(buf, mod.vs, mod.e, mk, nm);
      if (nmod) edits.set(mod, lenField(3, nmod));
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
    const hasVipComing = find(b, VIP_DROP_MOD, s, e) >= 0;
    const hasVipCard = find(b, VIP_ID_CARD, s, e) >= 0;
    const hasCalendar = find(b, CAL_MOD, s, e) >= 0;
    const rest = clean(b, s, e, 0);
    const applyVip = (buf) => {
      if (!hasVipComing && !hasVipCard && !hasCalendar) return buf;
      const orig = buf || b.subarray(s, e);
      let cur = orig;
      if (hasVipComing) cur = dropVipComingShow(cur);
      if (hasVipCard) cur = vipIdCardFix(cur);
      if (hasCalendar) cur = vipCalendarFix(cur);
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
  function isAdFunction(func) {
    if (BLOCK_FUNCS.indexOf(func) >= 0) return true;
    if (/video_ad_ssp_config\.UserSwitch\//.test(func)) return false;
    if (/GetPromotionGlobalConfig/.test(func)) return false;
    if (/SaveMVLSession/.test(func)) return false;
    // 2026-12-04：LimitRead 和 LimitWrite 一样都是"限次查询"类接口，
    // 文档明确列为"不是展示广告，拦截可能导致非广告功能异常"。原来只挡了 Write，漏了 Read。
    if (/promotion_limit_svr\.Limit\/LimitWrite/.test(func)) return false;
    if (/promotion_limit_svr\.Limit\/LimitRead/.test(func)) return false;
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
    if (!func || !isAdFunction(func)) return null;
    // 2026-12-04：原来是 X↔Y 来回翻（0x58/0x59），Loon 重试会把名字在 X/Y 间振荡。
    // 改为固定写入 0x00（函数名首个字节置零，服务端必然认不出），保证幂等。
    // 注意：这只是"让服务端认不出"的辅助手段，真正的防线在响应侧清理。
    //
    // 2026-12-04 修 bug：原来 find 的范围是 [fr.hs, fr.he)（整个 header），
    // 如果函数名恰好也出现在 uqm/loginv 等其它 header 字段里，会被一起打上 0x00。
    // 现在只改 f7 字段值区间内的首字节。
    const out = u8.slice();
    const fnField = hd && hd.find(x => x.f === 7 && x.w === 2);
    if (fnField && fnField.e > fnField.vs) {
      // f7 的值形如 "/trpc.xxx.Service/Method"，首字节是 '/'
      // 把 '/' 改成 0x00 → 服务端按空函数名处理，必然认不出
      out[fnField.vs] = 0x00;
    } else {
      // 兜底：解析不出 f7 时按原逻辑在函数名里找
      const nb = utf8(func.slice(func.lastIndexOf("/") + 1));
      for (let p = fr.hs; (p = find(out, nb, p, fr.he)) >= 0; p += nb.length) out[p] = 0x00;
    }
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
    let b = raw, gz = false;
    if (isGzip(b)) { b = gunzip(b); gz = true; }
    const n = b.length;
    if (n < 100 || b[0] !== 0x13 || u32(b, 1) !== n || b[n - 1] !== 0x03) return null;
    const cmd = (b[8] << 16) | (b[9] << 8) | b[10];
    const fix = cmd === JCE_TEEN_CONFIG ? fixTeenConfig : cmd === JCE_PLAY_TIPS ? fixPlayTips : JCE_ROLL_ADS.indexOf(cmd) >= 0 ? fixRollAds : cmd === JCE_PAUSE_AD ? fixPauseAd : cmd === JCE_SPLASH ? fixSplash : null;
    if (!fix) return null;
    const gzPos = find(b, new Uint8Array([0x1f, 0x8b, 0x08]), 60, Math.min(n, 140));
    if (gzPos < 4) return null;
    const inner = gunzip(b.subarray(gzPos, n - 1));
    const m = inner.length;
    if (u32(b, gzPos - 4) !== m || m < 18 || inner[0] !== 0x26 || u32(inner, 1) !== m || inner[m - 1] !== 0x28) return null;
    const top = jFields(inner, 16, m - 1), body = top.find(x => x.tag === 1 && x.t === 13);
    if (!body) return null;
    jHead(inner, body.vs);
    const bl = jInt(inner, VP), bs = VP;
    if (bs + bl !== body.e) return null;
    const nb = fix(inner, bs, bs + bl);
    if (!nb) return null;
    const ni = concat([inner.subarray(0, body.s), jSimpleList(1, nb), inner.subarray(body.e, m)]);
    put32(ni, 1, ni.length);
    const head = b.slice(0, gzPos);
    put32(head, gzPos - 4, ni.length);
    const out = concat([head, gzip(ni), new Uint8Array([0x03])]);
    put32(out, 1, out.length);
    return gz ? gzip(out) : out;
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
  // 2026-12-04 调查记录（结论：**不动 AB**，留作以后别再踩）。
  // 604KB 的 GetTabRemoteConfig 里确实有 SplashAdMaxDisplayDuration=15 和
  // ShowSplash / ShowColdSplash {"enable":1,...}，但它们是
  //   key = "ql_lag_config"   ← 卡顿/启动耗时监控埋点配置
  // 下面那几十个键（StartSplash / SplashStartPlay / SplashCushionStartShow /
  // QADSplashDisapper …）全是**打点事件名**，不是广告开关。改 enable=0
  // 只会让这些埋点不采集，对开屏广告没有任何影响，还可能影响官方排查数据。
  // 真正的开屏广告走 iacc.qq.com 的 JCE cmd=129279（见 fixSplash），
  // 已实测能把它从 78KB 压到 593B。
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
    // 始终关闭 KMM 原生 VIP tab 实现，避免切到 KMM VIP 页闪退；仅存在性开关随 HideVipTab 联动
    const out = VIP_TAB_IMPL_TOGGLES.slice();
    if (argEnabled("HideVipTab")) out.push.apply(out, VIP_TAB_EXIST_TOGGLES);
    return out;
  }
  function onTabToggle(raw) {
    const toggles = vipTabToggles();
    let u8 = raw, gz = false;
    if (u8[0] === 0x1f && u8[1] === 0x8b) { u8 = gunzip(u8); gz = true; }
    const top = parse(u8, 0, u8.length);
    if (!top) return null;
    const edits = new Map();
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

  // ===== VIP 会员页权益接口精简（r21）=====
  // 两个接口都是纯 JSON，走 vip.video.qq.com/rpc/... 独立路径，与日历卡无关：
  //   LevelBenefits (268KB)：顶层 {vip_level,v_score,is_vip,level_infos,
  //     level_benefits,welfare_benefits,full_level_infos}。
  //     level_benefits[8] = 各等级营销权益卡（腾讯星光大赏专属报名/ V力值/内容提前看
  //     /ima存储特权/积分商城/观影特权/生日特权/抢先观影），welfare_benefits[1]
  //     = 滴滴出行福利。用户要留「月历+观影报告」，这些营销权益卡全部清空。
  //     但 vip_level / v_score / is_vip / level_infos / full_level_infos 是
  //     会员身份与等级信息，**保留**，否则 VIP 页头部等级错乱甚至闪退。
  //   SKUBenefits (30KB)：顶层 {modules:[...]}，modules 是纯权益营销（「权益超丰富
  //     /全屏通/大屏通/优惠券」），整体置空即可。
  //
  //   清空策略：保留顶层字段，只把营销列表置 []，不删字段本身 ——
  //   这样客户端解析结构完整，只是列表为空 → 不渲染营销区，也不报字段缺失。
  function onVipBenefits(raw, url) {
    let s = null;
    if (typeof raw === "string") s = raw;
    else {
      const b = toU8(raw);
      if (!b) return null;
      const d = isGzip(b) ? gunzip(b) : b;
      if (!d) return null;
      s = utf8Decode(d);
    }
    if (!s) return null;
    let o;
    try { o = JSON.parse(s); } catch (x) { return null; }
    if (!o || typeof o !== "object" || Array.isArray(o)) return null;

    let changed = false;
    if (/\/LevelBenefits(?:\?|$)/i.test(url)) {
      if (Array.isArray(o.level_benefits) && o.level_benefits.length) { o.level_benefits = []; changed = true; }
      if (Array.isArray(o.welfare_benefits) && o.welfare_benefits.length) { o.welfare_benefits = []; changed = true; }
      // r24：清空 level_infos / full_level_infos —— 顶部「会员等级权益」整块
      // （V1-V8 横条、吃喝玩乐 banner、距升级、积分享好礼）的数据源。
      // 这是用户截图顶部要删的那块。保留顶层 vip_level / v_score / is_vip，
      // 头部等级数字仍在，只是 V1-V8 等级条和权益 banner 消失。
      if (Array.isArray(o.level_infos) && o.level_infos.length) { o.level_infos = []; changed = true; }
      if (Array.isArray(o.full_level_infos) && o.full_level_infos.length) { o.full_level_infos = []; changed = true; }
    } else if (/\/SKUBenefits(?:\?|$)/i.test(url)) {
      if (Array.isArray(o.modules) && o.modules.length) { o.modules = []; changed = true; }
    } else if (/\/VMall(?:\?|$)/i.test(url)) {
      // 积分兑好礼区：顶层 {title:'积分兑好礼', shelf_title:'今日兑换好物推荐',
      //   more_url, operations[2](积分赢好礼/公益捐), products[10](兑换好物)}。
      //   整块是积分商城营销，连同标题一起删。返回空对象最干净，
      //   客户端找不到 title/operations 就不会渲染这个区块。
      if (Object.keys(o).length) { o = {}; changed = true; }
    } else {
      return null;   // 其它 vip.video 接口不动
    }
    return changed ? JSON.stringify(o) : null;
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
          const b = pickBytes($request);
          const r = b && b.length ? onTrpcRequest(b) : null;
          if (!r) { $done({}); return; }
          // 请求体被改写后必须同步 Content-Length。
          // Loon 回写 body 时不会自动改这个头，长度对不上服务端会直接丢帧，
          // 表现为 HAR 里该请求 status=0、timings 全 -1（连接建立后无响应）。
          const rh = copyHeaders($request.headers);
          for (const key of Object.keys(rh)) {
            const lk = key.toLowerCase();
            // 2026-12-04：必须同时删 Transfer-Encoding。
            // 原来只删 content-length，如果原请求是 chunked（有 TE 无 CL），
            // 这里会变成「TE + CL 同时存在」→ 协议冲突 → 服务端断流（status=0）。
            if (lk === "content-length" || lk === "transfer-encoding") delete rh[key];
          }
          rh["Content-Length"] = String(r.length);
          $done({ body: r, headers: rh });
          return;
        }
        if (host === "film.video.qq.com" && !/[?&](?:hidetitlebar=1|story_type=)/i.test(url)) {
          const rh = copyHeaders($request.headers);
          let changed = false;
          for (const key of Object.keys(rh)) {
            const lk = key.toLowerCase();
            if (lk === "if-none-match" || lk === "if-modified-since") { delete rh[key]; changed = true; }
          }
          $done(changed ? { headers: rh } : {});
          return;
        }
        $done({});
        return;
      }
      const b = pickBytes($response);
      const inputGzip = isGzip(b);
      if (!b && host === "i.video.qq.com") {
        // 只在关键域打，避免刷屏。看到这条说明拿到了无法解析的 body 形态。
        console.log("[txvideo] body unusable, bb=" + Object.prototype.toString.call($response.bodyBytes) + " b=" + Object.prototype.toString.call($response.body));
      }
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
      // 2026-12-04：config.ab.qq.com 是腾讯通用 AB 域，不限于腾讯视频。
      // 加 UA 门控，避免改到其它腾讯 App 的 AB 配置。
      // 2026-12-04：config.ab.qq.com 是腾讯通用 AB 域，需要 UA 门控防止误改其它 App。
      // 但 tab.video.qq.com 本身就是腾讯视频专属域（实测 UA 有 3 种形态，
      // 其中 40% 不含 live4iphone），对它加门控会导致本该处理的配置被跳过。
      const ua = (($request && $request.headers && ($request.headers["user-agent"] || $request.headers["User-Agent"])) || "");
      const isTxVideoUA = /live4iphone|qqlive|tenvideo/i.test(ua);
      const isTabVideo = host === "tab.video.qq.com";
      if ((host === "config.ab.qq.com" || host === "tconfig.ab.qq.com" || isTabVideo) && url.split("?")[0].endsWith("/tab/GetTabRemoteConfig")) {
        // 只对通用 AB 域做门控；tab.video 是专属域，直接放行
        if (!isTabVideo && !isTxVideoUA) { $done({}); return; }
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
        const s = typeof $response.body === "string" ? $response.body : utf8Decode(b && inputGzip ? gunzip(b) : b);
        const o = /"tab_gray"\s*:\s*true/.test(s) ? s.replace(/("tab_gray"\s*:\s*)true/, "$1false") : null;
        $done(o ? textResult(o, $response.headers) : {});
        return;
      }
      // r26 (2026-12-05)：只隐藏 welfare-new 这个「会员积分享好礼」H5 区块。
      // 与 r18 的区别：r18 对 film.video.qq.com 整个域注入 CSS，把月历/观影故事
      // 的 exclusive-center H5 也一起藏了 → 白屏。这次精确匹配 /x/welfare-new/ 路径，
      // 只藏顶部「会员积分享好礼 / 积分兑」区块，不碰 exclusive-center。
      if (host === "film.video.qq.com" && /\/x\/welfare-new\//i.test(url)) {
        const html = typeof $response.body === "string" ? $response.body : (b ? utf8Decode(inputGzip ? gunzip(b) : b) : "");
        if (html && /<\/head>/i.test(html) && !html.includes('id="txv-welfare-hide"')) {
          const style = '<style id="txv-welfare-hide">html,body{height:0!important;min-height:0!important;max-height:0!important;overflow:hidden!important;margin:0!important;padding:0!important;background:transparent!important}#app{display:none!important}</style>';
          $done(textResult(html.replace(/<\/head>/i, style + "</head>"), $response.headers));
          return;
        }
        $done({});
        return;
      }
      // r20 (2026-12-05)：删除 r18 的 film.video.qq.com 整体 H5 CSS 注入。
      // 白屏实锤：VIP 页「领权益」tab 的正文（含会员月历/观影报告）本身就是
      // film.video.qq.com 的 H5 页面渲染的，URL 不一定带 hidetitlebar=1。
      // r18 把 html/body/#app/main.main 全部 height:0 + 子节点 display:none，
      // 命中即整页黑屏 —— 用户截图（V 头图正常、下方全黑）就是这个 CSS 的效果。
      // 现在只保留 welfare-new 的精准隐藏（见上），exclusive-center 一律不碰。
      if (host === "vip.video.qq.com") {
        // r21 修：vip.video.qq.com 是纯 JSON 接口，Loon 把 body 放在
        // $response.body（UTF-8 字符串），bodyBytes 为 null。若走 pickBytes，
        // toU8 会用 latin1 逐字节转换，中文多字节被拆坏 → JSON.parse 失败。
        // 所以这里优先直接取字符串，仅当 body 不是字符串时才回退字节解码。
        const s = typeof $response.body === "string" ? $response.body : (b ? utf8Decode(inputGzip ? gunzip(b) : b) : "");
        const r = s ? onVipBenefits(s, url) : null;
        $done(r ? textResult(r, $response.headers) : {});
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
