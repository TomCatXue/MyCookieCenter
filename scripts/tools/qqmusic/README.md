# QQ音乐 · 签到与金币领奖

基于原作者 **TG@ZenMoFiShi** 的 [`ZenmoFeiShi/Qx/qqmusic.js`](https://github.com/ZenmoFeiShi/Qx/blob/main/qqmusic.js)（上游 `2.0.1`）制作 Loon 插件。签到、续期、金币任务领奖、抽奖与签名保留上游业务逻辑，适配 Loon 运行层并保留 Quantumult X / Surge / Stash 兼容；当前本地适配版为 `2.0.3`，保留抓取登录状态弹窗，定时任务默认静默。

## 文件

| 文件 | 说明 |
| :--- | :--- |
| [`loon/QQMusic.plugin`](../../../loon/QQMusic.plugin) | Loon 插件配置 |
| [`qqmusic.js`](./qqmusic.js) | 适配后的业务脚本 |
| [`icons/qqmusic.jpg`](../../../icons/qqmusic.jpg) | QQ 音乐 App Store 官方图标（512×512） |

## 使用

1. 在 Loon 中导入插件：
   `https://raw.githubusercontent.com/TomCatXue/MyCookieCenter/refs/heads/main/loon/QQMusic.plugin`
2. 打开 QQ 音乐，进入「金币签到」页面一次，触发 `GetSignInSummary` 请求并更新本机登录状态；首次抓取或登录材料变化时会弹窗提示。
3. 插件默认每 5 分钟执行一次。需要调整频率时，在 Loon 插件参数中修改 **定时参数**；定时任务默认不弹窗，需要汇总通知时开启 **任务通知**。

> 听歌、收藏、看视频等任务仍需在客户端完成；脚本只领取客户端已达标、可领取的奖励。

## 登录状态与自动续期

- 抓取成功时，仅在首次保存或 `authst` / `refresh_key` 发生变化时弹窗，避免同一登录状态被重复请求时刷屏。
- 抓取到 `refresh_key` 时，脚本会在每天首次运行时调用 `music.login.LoginServer/Login` 自动续期 `musickey`，成功后回写新的 `authst` 与 `refresh_key`；开启「任务通知」时，汇总中会显示“登录已自动续期”。
- 如果抓取结果缺少 `refresh_key`，弹窗会明确提示“暂不能自动续期”；此时需要重新进入金币签到页抓取完整登录材料。
- 自动续期依赖服务端签发的 `refresh_key` 仍然有效；若其过期或被服务端拒绝，日志会提示“续期未完成，使用当前登录状态查询”，此时重新抓取即可。

## 通知策略

- 登录状态弹窗：首次抓取或登录材料变化时仍会弹窗，不受任务通知开关影响。
- 定时任务通知：默认关闭；开启 `notifyTask` 后，仅在首次签到、有奖励、抽奖、异常或时间预算不足时汇总推送一次。
- 任务日志：即使关闭弹窗，运行结果仍会写入 `qqmusic_qx_logs`，可在 Loon 脚本日志中查看。

## 定时参数

`cronExpression` 接受标准 5 段或 6 段 Cron 表达式：

- 5 段：`分 时 日 月 周`，默认 `*/5 * * * *`（每 5 分钟，等价于上游 `0,5,...,55 * * * *`）
- 6 段：`秒 分 时 日 月 周`

每轮脚本内部有 50 秒工作窗口与 120 秒运行锁；建议执行间隔不低于 2 分钟。

## 与上游的适配差异

- 网络请求：`$task.fetch` → Loon `$httpClient.post`，同时保留 QX 兼容分支。
- 存储：`$prefs` → Loon `$persistentStore`，保留原存储键 `qqmusic_qx_*`。
- 通知：`$notify` → Loon `$notification.post`；定时任务默认静默，可通过 `notifyTask` 开关恢复汇总通知。
- 运行锁释放：Loon 无 `removeValueForKey`，改为写入空值。
- 业务接口、签名算法、任务筛选与奖励核对未改动；新增抓取登录状态弹窗，并在汇总中展示续期结果。

## 来源与验证

- 原作者：TG@ZenMoFiShi
- 上游脚本：https://github.com/ZenmoFeiShi/Qx/blob/main/qqmusic.js
- 静态验证：`node --check`、插件规则校验与仓库 `node tools/verify.mjs`。
- 真机验证：需在 Loon 中启用 MITM 并进入 QQ 音乐金币签到页完成抓取后验证。
