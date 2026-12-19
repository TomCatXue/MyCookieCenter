# QQ音乐 · 签到与金币领奖

基于原作者 **TG@ZenMoFiShi** 的 [`ZenmoFeiShi/Qx/qqmusic.js`](https://github.com/ZenmoFeiShi/Qx/blob/main/qqmusic.js)（`2.0.1`）制作 Loon 插件。签到、续期、金币任务领奖、抽奖、签名与通知内容均保留上游业务逻辑，仅适配 Loon 运行层并保留 Quantumult X / Surge / Stash 兼容。

## 文件

| 文件 | 说明 |
| :--- | :--- |
| [`loon/QQMusic.plugin`](../../../loon/QQMusic.plugin) | Loon 插件配置 |
| [`qqmusic.js`](./qqmusic.js) | 适配后的业务脚本 |
| [`icons/qqmusic.jpg`](../../../icons/qqmusic.jpg) | QQ 音乐 App Store 官方图标（512×512） |

## 使用

1. 在 Loon 中导入插件：
   `https://raw.githubusercontent.com/TomCatXue/MyCookieCenter/refs/heads/main/loon/QQMusic.plugin`
2. 打开 QQ 音乐，进入「金币签到」页面一次，触发 `GetSignInSummary` 请求并更新本机登录状态。
3. 插件默认每 5 分钟执行一次。需要调整频率时，在 Loon 插件参数中修改 **定时参数**。

> 听歌、收藏、看视频等任务仍需在客户端完成；脚本只领取客户端已达标、可领取的奖励。

## 定时参数

`cronExpression` 接受标准 5 段或 6 段 Cron 表达式：

- 5 段：`分 时 日 月 周`，默认 `*/5 * * * *`（每 5 分钟，等价于上游 `0,5,...,55 * * * *`）
- 6 段：`秒 分 时 日 月 周`

每轮脚本内部有 50 秒工作窗口与 120 秒运行锁；建议执行间隔不低于 2 分钟。

## 与上游的适配差异

- 网络请求：`$task.fetch` → Loon `$httpClient.post`，同时保留 QX 兼容分支。
- 存储：`$prefs` → Loon `$persistentStore`，保留原存储键 `qqmusic_qx_*`。
- 通知：`$notify` → Loon `$notification.post`。
- 运行锁释放：Loon 无 `removeValueForKey`，改为写入空值。
- 业务接口、签名算法、任务筛选、奖励核对与通知文案未改动。

## 来源与验证

- 原作者：TG@ZenMoFiShi
- 上游脚本：https://github.com/ZenmoFeiShi/Qx/blob/main/qqmusic.js
- 静态验证：`node --check`、插件规则校验与仓库 `node tools/verify.mjs`。
- 真机验证：需在 Loon 中启用 MITM 并进入 QQ 音乐金币签到页完成抓取后验证。
