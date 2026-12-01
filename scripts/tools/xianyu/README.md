# 闲鱼皮肤（本地注入）

进闲鱼皮肤中心点开任意皮肤详情页 → 自动采集该皮肤素材到本地存储 → 之后聊天 / 闲鱼号 / 我的页面自动换上这套皮肤。**仅自己可见**，服务端不认可穿戴，不涉及购买。

## 原理

闲鱼皮肤是 12 个独立部件（皮肤套装/头像挂件/聊天气泡/聊天背景/闲鱼号背景/昵称/关注按钮/导航栏/底部导航光环/我的Tab光环），每个部件有独立 `assetType`。客户端渲染时调用 `mtop.idle.user.dress.instance.list`（按 assetType 拉已拥有资产），本脚本拦截该响应，注入 `wearing=true` 的假资产，素材替换为采集到的皮肤素材（公开 CDN `gw.alicdn.com`，无鉴权）。

## 采集与注入链路

```
theme.detail（进皮肤详情页）   → 采集 packageContents 素材 → $persistentStore["XianyuSkin"]
instance.list（进聊天/闲鱼号） → 按 assetType 注入假资产   → 客户端渲染目标皮肤
```

## 安装

Loon → 插件 → 右上角 + → 粘贴插件 Raw 地址：

```text
https://raw.githubusercontent.com/TomCatXue/MyCookieCenter/refs/heads/main/loon/XianyuSkin.plugin
```

## 使用

1. 开启插件 + MITM（`acs.m.goofish.com`）
2. 进闲鱼皮肤中心，点开想穿的皮肤详情页（采集）
3. 完全退出闲鱼，重开
4. 进聊天窗口 / 闲鱼号 / 我的页面看效果

## 已知限制

- **仅自己可见**：服务端不认可，别人看你仍是默认皮肤
- **采集后需重开闲鱼**：instance.list 有本地缓存
- **可能部分部件不生效**：个人主页背景等走 DinamicX 动态模板（`my_fy25_header.zip`），不从 instance.list 读取，这类部件需另行定位渲染接口
