# 移动云盘凭据捕获

Loon 仅负责在抓包时自动收集 `Authorization`、`deviceToken` 与真机 `UA`，日常签到与滑块抢兑统一由青龙脚本 [`ql_script/ydyp.js`](../../../ql_script/ydyp.js) 执行。

## 文件

| 文件 | 作用 |
| :--- | :--- |
| [`yundisk.cookie.js`](./yundisk.cookie.js) | 拦截 `user-njs.yun.139.com/user/` 抓 `Authorization` + `UA`，拦截 `receiveV3` 抓设备令牌并回填 `ydyp_data` |

## 变量（BoxJS：`DaiDaiPanel.boxjs.json`）

| 变量 | 说明 |
| :--- | :--- |
| `ydyp_data` | 多账号 JSON 数组（含 `phone` / `Authorization` / `deviceToken` / `ua`），可整段复制为青龙 `YDYP_AUTH` |
| `ydyp_device_token` | 由 `receiveV3` 请求体自动捕获的设备令牌 |
| `ydyp_ua` | 真机 App User-Agent |
| `ydyp_device_id` | 全局设备 ID（可选） |
| `ydyp_cache` | 捕获脚本维护的账号元数据缓存 |

## 抓取方法

1. 在 Loon 中启用 [`DaiDaiPanel.plugin`](../../../loon/DaiDaiPanel.plugin) 并开启「移动云盘」开关及 MITM。
2. 打开移动云盘 App 首页触发 `Authorization` 捕获，再进「签到领云朵」页领一次云朵即可补齐 `deviceToken` 与真机 `UA`。
3. 如已配置呆呆面板，凭据会自动同步为 `YDYP_AUTH`；也可在 BoxJS 中复制 `ydyp_data` 填入青龙环境变量 `YDYP_AUTH`。
