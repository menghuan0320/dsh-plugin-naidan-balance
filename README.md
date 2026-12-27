# 🥚 奶蛋余额桌宠 · `dsh-plugin-naidan-balance`

一颗圆滚滚、无手脚的原味光滑奶蛋桌面宠物插件，专为 **DeepSeek Harness (DSH)** 打造，用头顶气泡实时显示你的 DeepSeek API 账户余额。

## ✨ 功能特性

* **圆滚滚光滑奶蛋**：采用 512×512 高清透明底圆蛋形象，自带柔和呼吸律动与拖拽落地 Q 弹效果。
* **气泡实时看余额**：头顶玻璃质感对话气泡实时显示 DeepSeek 账户余额，自动适配 DSH 深色/浅色主题。
* **余额明细与快捷操作**：点击气泡展开详情，查看 **充值余额 / 赠送余额 / 本次已花 / 更新时间**，支持一键刷新与直达官方充值页。
* **灵动消费反馈**：
  * 检测到余额扣减 → 奶蛋微微抖动红闪、冒冷汗、头顶飘出 `-¥0.01`；
  * 检测到余额充值 → 奶蛋开心连跳、冒星星、头顶飘出 `+¥20.00`；
  * 余额低于预警线（默认 ¥5，可在气泡设置里修改）→ 琥珀色气泡 + 委屈提醒。
* **安全零泄露**：API Key 仅在 DSH Node 侧通过 `ctx.credentials.resolve('DEEPSEEK_API_KEY')` 读取并代理请求官方 `/user/balance` 接口，**绝不下发到浏览器端**。
* **Windows 桌面常驻悬浮（默认开启）**：只要 DSH 还在后台运行，圆奶蛋就会透明置顶悬浮在你的 Windows 桌面上（最小化 DSH 也能一直看到余额）；当你关闭 DSH 时，奶蛋会自动退出，不留后台残留进程。
* **右键菜单控制**：右键桌面奶蛋可随时刷新余额、显隐气泡、切换深浅色、调整小/中/大尺寸、切换置顶或重置回右下角。
* **微信特别关心提醒（零封号风险）**：仅只读监听 Windows 系统通知中心，绝不注入或触碰微信本体。在气泡「设置」里填入特别关心联系人昵称/备注后，对方发来微信时奶蛋会响起清脆提示音、持续蹦跶并在气泡中醒目提醒，**只要不点击奶蛋提醒就一直保留**；支持「隐私隐藏正文」与「一键测试提醒」。
* **自由拖拽 & 位置记忆**：可拖到桌面任意角落并记住位置。

## 📦 安装方式

### 方式一：命令行直接安装（推荐）

**DSH Desktop 桌面端**：
```bash
dsh plugin --profile desktop add github:menghuan0320/dsh-plugin-naidan-balance
```

**DSH Web 版**：
```bash
dsh plugin --profile web add github:menghuan0320/dsh-plugin-naidan-balance
```

### 方式二：在 DSH 客户端本地目录安装
1. 将本仓库下载或 `git clone` 到本地文件夹。
2. 在 DeepSeek Harness 的 **设置 → 插件** 面板中，选择添加本地插件目录，并重启 DSH 即可生效。

## ⚙️ 配置说明（可选）

可在 `cordis.patch.yml` 中按需调整默认配置：

```yaml
- insert:
    - id: naidan-balance
      name: dsh-plugin-naidan-balance
      config:
        refreshMs: 30000          # 自动刷新间隔（毫秒），默认 30 秒
        apiKeyEnv: DEEPSEEK_API_KEY
        baseUrl: https://api.deepseek.com
        endpoint: /user/balance
        lowBalanceThreshold: 5    # 低余额预警阈值
        desktopFloat: true        # Windows 桌面常驻悬浮（设为 false 则仅在 DSH 窗口内显示）
        wechatNotify: true        # 微信特别关心提醒（基于 Windows 系统通知，零封号风险）
        wechatContacts: []        # 可预填联系人关键词，也可直接在气泡设置中填写
        wechatHidePreview: false  # 隐私模式：true 时仅显示发信人，不显示消息正文
```

## 🧪 本地预览与测试

无需依赖任何第三方 npm 包（Node >= 20 即可运行）：

```bash
# 运行自动化测试
node --test test/plugin.test.mjs

# 启动本地交互预览页（可模拟扣费、充值、低余额、深浅色切换）
node scripts/preview-server.mjs
```

打开浏览器访问 `http://127.0.0.1:4791/` 即可体验。

## 🙏 素材致谢与许可

* 代码以 [MIT License](LICENSE) 开源。
* 奶蛋透明素材源自公开社区图库 `naifamily.cloud`（原味光滑奶蛋 `NAI-0019`），仅作非商业个人同人娱乐用途。
