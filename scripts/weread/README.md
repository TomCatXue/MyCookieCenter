# 微信读书

Loon 负责凭据捕获与去广告，每日领卡、翻牌抽奖（周二更新）与限免好书（周四更新）任务统一由青龙脚本 [`ql_script/weread.js`](../../ql_script/weread.js) 执行；翻牌与限免在各自更新周期内每日自动执行。

| 文件 | 用途 | 配套配置 |
| :--- | :--- | :--- |
| [`weread_cookie.js`](./weread_cookie.js) | Loon 凭据捕获（写入 `weread_auth_v2` 并同步呆呆面板 `WEREAD_AUTH`） | [`DaiDaiPanel.plugin`](../../loon/DaiDaiPanel.plugin) |
| [`ql_script/weread.js`](../../ql_script/weread.js) | 青龙主任务（领卡 + 翻牌抽奖 + 限免好书） | 环境变量 `WEREAD_AUTH` |

## 青龙配置

| 项 | 值 |
| :--- | :--- |
| 环境变量 | `WEREAD_AUTH` |
| 定时 | `0 23 * * *` |
| 值格式 | `{"vid":"...","skey":"...","refreshToken":"...","deviceId":"...","wrVid":"...","wrSkey":"..."}` |

## 脱机换票

只要凭据包含 `refreshToken` 与 `deviceId`，`skey` 过期时 `ql_script/weread.js` 会自动调用 `/login` 换票并按 `vid` 回写 `weread_session.json`，后续运行自动加载最新会话，无需反复抓包。

## 抓取顺序

1. 启用 [`DaiDaiPanel.plugin`](../../loon/DaiDaiPanel.plugin) 的「微信读书」开关并信任 MITM 证书。
2. 打开微信读书 App 进入「我」捕获基础凭据，再打开「周二翻牌」页补齐 Web 票据（`wr_vid`/`wr_skey`）。
3. 如需激活 100% 脱机自动换票，在 App 内退出并重新登录一次以捕获 `/login` 的 `refreshToken` 与 `deviceId`。
