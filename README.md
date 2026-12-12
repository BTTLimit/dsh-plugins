# DSH 插件（自用）

四个 [DeepSeek Harness](https://github.com/deepseek-ai) 的 Web 客户端插件，都是自用的小工具，按需装。

## 功能

- **content-search**：侧边栏「内容搜索」，搜所有会话的消息正文，点结果打开会话并用 CSS Custom Highlight 高亮命中
- **open-in-default-app**：会话里的文件链接交给**本机应用**打开，不走右侧预览；可按扩展名指定首选应用
- **chat-turn-nav**：`右 Ctrl + ←/→` 按「轮」跳转，落点与点右侧 turn rail 一致
- **chat-auto-expand**：自动展开思考块与工具详情，手动折叠过的行不会再被展开

## 安装

在 DSH 的 profile 目录（`%USERPROFILE%\.dsh\profiles\<profile>`）里：

1. `package.json` 的 `dependencies` 加一条 link 依赖：

   ```json
   "@local/content-search": "link:C:/path/to/dsh-plugins/content-search"
   ```

2. 同一个文件的 `dsh.profile.bundles` 数组里加上包名。
3. 重启 DSH。

## 使用

- 四个插件都**没有构建步骤**，`client.js` 就是最终产物，改完热加载或重启即可生效。
- 各自的功能与注意事项见对应目录的 README。

## 参与程度

| 环节 | 谁做的 |
| --- | --- |
| 需求、方向、验收 | 用户 |
| 代码实现、文档、调试 | AI（DeepSeek Harness 会话） |

四个插件全部由 AI 写；哪些值得留、装不装由你决定。

> 仓库的提交作者都是账号本人——AI 没有独立账号，所以参与程度只能这样说明，`git log` 里看不出来。

<details>
<summary>详细说明（原有内容）</summary>

四个 [DeepSeek Harness](https://github.com/deepseek-ai) 的 Web 客户端插件，都是自用的小工具，按需装。

| 目录 | 作用 | 体量 |
| --- | --- | --- |
| [`content-search`](content-search/) | 侧边栏「内容搜索」：搜所有会话的**消息正文**，点结果打开会话并高亮命中 | 28 KB |
| [`open-in-default-app`](open-in-default-app/) | 会话里的文件链接用**本机应用**打开，不走右侧预览 | 27 KB |
| [`chat-turn-nav`](chat-turn-nav/) | 右 Ctrl + ← / → 按「轮」跳转对话 | 18 KB |
| [`chat-auto-expand`](chat-auto-expand/) | 自动展开思考块与工具详情 | 16 KB |

## 这些是什么

DSH 的插件就是一个 npm 包：`package.json` 里声明 `dsh.client` / `dsh.bundle`，配一个 `cordis.patch.yml`，客户端部分在浏览器里通过 `window.__ModuleLoader__.load(...)` 注册，往 DSH 的 UI 槽位里插内容，或者拦一下原有行为。

四个插件都**没有构建步骤**：`client.js` 就是最终产物，改完直接生效（DSH 热加载或重启）。

## 安装

在 DSH 的 profile 目录（`%USERPROFILE%\.dsh\profiles\<profile>`）里：

1. `package.json` 的 `dependencies` 增加一条 link 依赖：

   ```json
   "@local/content-search": "link:C:/path/to/dsh-plugins/content-search"
   ```

2. 同一个文件的 `dsh.profile.bundles` 数组里加上包名：

   ```json
   "@local/content-search"
   ```

3. 重启 DSH。

包名保持 `@local/*` 是为了和本机的开发目录一一对应；换位置装的话，把 `package.json` 里的 `name` 和 `client.js` 顶部 `__ModuleLoader__.load({ id: ... })` 的 id 一起改。

## 已知限制

- 这几个插件都贴着 DSH 的内部结构写：UI 槽位名（`conversation.header.leading`、`conversation.composer.dock`）、DOM 选择器（`[data-slot="conversation.chat.flow"]`、`[data-disclosure-row]` 等）、Host 提供的 API（`session.search`、`account.getBalance`）。**DSH 升级后可能失效**，失效了要跟着改选择器。
- 没有自动化测试，只有各目录下的 `selftest` 脚本（如果有）在开发时跑过。
- 只支持 Web 客户端，不涉及桌面端原生能力。

## 许可

[MIT](LICENSE)

</details>
