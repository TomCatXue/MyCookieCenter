# scripts/

按生态组织的核心自动化与网络扩展脚本。

| 目录 | 范围 | 配套插件 / 定时任务 |
| :--- | :--- | :--- |
| [`weread/`](./weread/) | 微信读书：Loon 凭据捕获 | [`DaiDaiPanel.plugin`](../loon/DaiDaiPanel.plugin) · [`ql_script/weread.js`](../ql_script/weread.js) |
| [`cmcc/`](./cmcc/) | 中国移动：净屏与轮播净化 | [`ChinaMobile.plugin`](../loon/ChinaMobile.plugin) |
| [`telecom/`](./telecom/) | 中国电信：凭据捕获（抽奖/权益/山西） | [`DaiDaiPanel.plugin`](../loon/DaiDaiPanel.plugin) · [`ql_script/`](../ql_script/) |
| [`tools/`](./tools/) | 独立单功能工具（哔哩哔哩、Pixiv、移动云盘捕获、扫描全能王等） | 见各子目录下的说明与专属 `.plugin` |
| [`tools/txvideo/`](./tools/txvideo/) | 腾讯视频：全量广告净化 + 简洁模式 / 底栏裁剪 | [`TencentVideo.plugin`](../loon/TencentVideo.plugin) |
| [`tools/tenvideo/`](./tools/tenvideo/) | 腾讯视频：App 内直抓 Cookie + 续期 + 签到 + 抽奖 + 领券 | [`TencentVideoCheckin.plugin`](../loon/TencentVideoCheckin.plugin) |
