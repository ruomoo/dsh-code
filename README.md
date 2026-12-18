# DSH Code

DeepSeek Harness 的代码预览增强插件：接管代码预览，提供 **CodeMirror 6** 与 **Monaco** 两种渲染器，以及 Cmd+Click 跳定义、hover、引用列表、大纲与面包屑。

- 目标宿主：官方 `DeepSeek Harness` **0.2.2-rc.5**（Desktop profile）
- 接管后缀：`.ts .tsx .js .py .java .md .markdown .xml .svg .xsd .xsl .xslt .plist .json .jsonc`（其余后缀仍走内置渲染器）
- 插件目录：[`plugins/dsh-code-plugin/`](plugins/dsh-code-plugin/)
- 设计文档：[`docs/dsh-code-plugin.md`](docs/dsh-code-plugin.md)
- 格式支持盘点与方案：[`docs/p03-code-format-support.md`](docs/p03-code-format-support.md)

## 安装

在 DSH 会话里用 `plugin_manager` 把本地目录装进 profile：

```
plugin_manager(install_bundle, target: "<repo>/plugins/dsh-code-plugin")
```

装好后刷新页面即可。插件以 symlink 方式链接，**移动或删除本仓库会让安装失效**，需要重新安装。

## 构建

```sh
cd plugins/dsh-code-plugin
npm install
npm run build     # esbuild → dist/client.js
```

## 测试

```sh
cd plugins/dsh-code-plugin
npm test          # Playwright 无头验收：26 项（含 Monaco 挂载）
```

页面级验收需要一台运行中的 DSH：`node test/accept-page.mjs "<带 token 的 URL>"`。

## 使用

刷新页面 → 打开任意 `.ts/.tsx/.js/.py/.java` 文件 → 标题栏下拉可选 **CodeMirror** 或 **Monaco**。

| 动作 | 行为 |
|---|---|
| `Cmd/Ctrl + Click` | 跳到定义（新 tab，定位到行） |
| 悬停 | 显示语言服务器返回的类型/签名 |
| `Alt + Click` | 列出引用，点击可跳转 |
| 大纲/`…` | 基于 Lezer 语法树的符号菜单 |
| 终端图标 | 在当前格新开终端 tab（cwd 为会话工作区；宿主不支持指定 tab 位置） |
| `Cmd/ Ctrl + F` | 文件内搜索（CodeMirror） |

## 结构

```
plugins/dsh-code-plugin/
  index.js                 # host：查询路由 + Monaco 静态路由（信任闸门在每条路由上）
  src/client/
    entry.js               # 模块加载器入口，注入 React/ReactDOM
    plugin.jsx             # 组装：注册 CodeMirror/Monaco 两个渲染器与 body、样式/词典
    body.jsx               # 文档正文：引擎生命周期、请求、chrome 状态
    codemirror.js          # CodeMirror 6 引擎
    monaco.js              # Monaco 引擎（按需 AMD 构建，隔离全局 AMD）
    outline.js             # Lezer 大纲/面包屑数据
    requests.js            # 路由/地址/目录列举（唯一 wire 词表）
    chrome.jsx             # 面包屑、菜单、hover 浮层、引用面板（纯展示）
    context.js             # 宿主 React 绑定
  dist/client.js           # 已构建的浏览器 bundle
  test/                    # 无头验收与页面验收脚本
```
