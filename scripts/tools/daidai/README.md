# 呆呆面板 · 凭据自动同步

各应用抓包脚本内置呆呆面板 Open API 客户端，实现“捕获即同步”，彻底免去手动复制。

## 它是怎么工作的

各捕获脚本（微信读书、移动云盘、扫描全能王、中国电信）在捕获或更新凭据后，直接调用呆呆面板 Open API：

1. 用 `App Key + App Secret` 调用 `POST /api/open-api/token`，换取 24 小时 Bearer Token 并本地缓存。
2. 用 Token 调用 `GET /api/envs?names=<变量名>&all=1` 查询同名变量。
3. 变量不存在则 `POST /api/envs` 创建；只存在一条则 `PUT /api/envs/<id>` 更新；
4. 存在多条同名变量时，按账号特征（微信读书 `vid`、移动云盘 `phone`、扫描全能王 `client_id`、中国电信 `phone`）精准匹配更新；若未匹配到当前账号，主动拒绝覆盖防止串号。
5. 同步过程受 3.5 秒熔断保护，回调完成后立即放行请求并弹出通知，既不丢失通知也不卡死 App 上网。

## 安装与配置

1. 在呆呆面板「Open API」创建应用，至少勾选 `envs`（环境变量）权限。
2. 安装 Loon 插件 [`DaiDaiPanel.plugin`](../../../loon/DaiDaiPanel.plugin)。
3. 配置面板连接（以下两种方式任选其一，插件传参会自动持久化回 BoxJS）：
   - **方式一（Loon 插件参数）**：直接在 `DaiDaiPanel.plugin` 参数中填写 `daidai_url`、`daidai_key`、`daidai_secret`；
   - **方式二（BoxJS 配置）**：订阅 [`DaiDaiPanel.boxjs.json`](../../../boxjs/DaiDaiPanel.boxjs.json)，进入「呆呆面板 · 凭据自动同步」卡片填入面板地址与密钥。

> 手机必须能访问面板地址；若面板部署在内网宿主机，请填入局域网 IP（例如 `http://192.168.1.10:5700`），不要填 `127.0.0.1`。

## 同步目标映射

| 应用 | BoxJS 键 | 面板环境变量名 | 账号特征 / 备注 |
| :--- | :--- | :--- | :--- |
| 微信读书 | `weread_auth_v2` | `WEREAD_AUTH` | `vid`（自动携带 `prefer_coin`） |
| 移动云盘 | `ydyp_data` | `YDYP_AUTH` | `phone`（含 `Authorization` / `deviceToken` / `ua`） |
| 扫描全能王 | `camscanner_data` | `camscanner_data` | `client_id` |
| 中国电信 5G会员 | `telecom_draw_session_key` | `dxlin` / `TELECOM_DRAW_SESSION_KEY` | 优先按手机号缝合进 `dxlin` 第 4 段 |
| 中国电信 权益/山西 | `telecom_rights_auth` / `sx_benefit_cookie` | 本地 BoxJS 留存 | 供排障与查看 |

## 验证

```powershell
node tools/verify.mjs
node -e "JSON.parse(require('fs').readFileSync('boxjs/DaiDaiPanel.boxjs.json','utf8')); console.log('JSON_OK')"
```
