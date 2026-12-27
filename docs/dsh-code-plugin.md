# DSH 代码查看器插件（IDE 化预览）方案

- 状态：草案 v2（2026-12-03 选定 A + E：接管代码视图 + CodeMirror 6），待评审
- 日期：2026-12-03
- 适用：官方 `DeepSeek Harness` **0.2.2-rc.5**（client 插件形态，Desktop profile）
- **更新（2026-12-27）**：Monaco 可选渲染器已移除，插件现在只使用 CodeMirror 6；文中 Monaco 相关段落（尤其 §5.4）仅保留为当时的设计记录。

## 0. 一句话结论

不做独立 IDE，做一个**客户端插件**，分三层落地：

1. **层 0 · 暴露面**：把已装好的 `ctx.lsp` 包成带连接信任判定的 webServer 路由（约 0.5 天）；
2. **层 1 · A**：在 `documentPreviews` 的 `extension` 档接管代码视图；
3. **层 2 · E**：该视图的引擎为 CodeMirror 6（2026-12-27 起移除了可选的 Monaco 渲染器）。

到"跳定义 + hover + 折叠 + 文件内搜索"约 **5–7 天**。**大纲不在这条链上**：`ctx.lsp` 的 op 是封闭四元组，`documentSymbol` 不可达，要么自建 LSP client（+1–2 天），要么降级为缩进面包屑。

## 1. 背景与问题

现有预览（`@deepseek-ai/dsh-client-ui-sidebar-documentpreview`）是**只读高亮查看器**：

- `CodeBody.tsx` 只渲染 `CodeBlock`（高亮 / 行号 / 换行开关 / 复制），`onClick`、`metaKey` 一个都没有；
- 全仓 205 个已装包里搜 `lsp|tsserver|tree-sitter|ctags|symbol` 零命中——客户端没有任何符号能力；
- 唯一的"跳转"是聊天里的 `path:42` 链接：`openResource(fileAddress, { params: { line } })`，纯行号定位。

于是"在 DSH 里读代码"的实际体验是：能看，不能导航。

## 2. 已核实的事实

### 2.1 扩展点（都可从客户端插件使用）

| 扩展点 | 契约 | 用途 |
|---|---|---|
| `ctx.documentPreviews.register({ id, extensions, binaryExtensions?, priority, title, loading, wrap?, sourceLines? })` | 按后缀接管/补充预览，档位 `extension > builtin > fallback`，正文注册在 keyed slot `sidebar.right.tab.document` | 方案 A：替换代码视图 |
| `ctx.sidebarRightTabs.register(...)` | 新 tab 类型，`kind` + `sidebar.right.pane.tab` 正文 + title/actions slots | 方案 B：独立代码工作台 |
| `ctx.sidebarRight.openResource(address, opts)` | `opts` 支持 `params:{line}`、`destination:'sidebar'|'float'`、`paneId`、`replaceTab`、`revealIfOpened` | 所有方案的"跳过去" |
| `workspaceFiles` Remote | `read(sessionId, path, {offset})` / `readBytes(...)` | 读源码（与内置预览同一通道） |
| `fileAddressFor(sessionId, root, path)`（`@deepseek-ai/dsh-util-workspace-path`） | 拼 `dsh-resource://` 地址 | 跳转目标寻址 |
| `open-in-app`（已装 `ui-open-in-app` + `host-open-in-app`） | 把文件交给系统应用（只到文件，不到行） | 方案 D |
| `ctx.webServer` + `ctx.connection` | 注册路由；每条路由先问 connection 是否拒绝 | 层 0 暴露面：浏览器到达 `ctx.lsp`（`host-open-in-app` 的同一模式） |

暴露面为什么走 webServer 而不是 typert `@Remote`：后者能给浏览器 `ctx.remote.<ns>`，但 client 侧的命名空间清单是**构建期写死的 32 个 import**（`api-remotes/src/client/index.ts:4–35`），没有 lsp；这个包在 `app.asar` 里，第三方插件加不进去。

### 2.2 host 侧 LSP（已于 2026-12-03 装好并验证）

profile `~/.dsh/profiles/desktop/cordis.patch.yml` 末尾插入三行：

```yaml
- insert:
    - id: lsp
      name: "@deepseek-ai/dsh-lsp"
    - id: lsp-stdio
      name: "@deepseek-ai/dsh-lsp-stdio"
      config:
        servers:
          typescript:
            command: ~/.dsh/profiles/desktop/node_modules/.bin/typescript-language-server
            args: [--stdio]
            initializationOptions: { tsserver: { path: <profile>/node_modules/typescript/lib/tsserver.js } }
            extensionToLanguage: { ".ts": typescript, ".tsx": typescriptreact, ".js": javascript }
          python:
            command: ~/.dsh/profiles/desktop/node_modules/.bin/pyright-langserver
            args: [--stdio]
            extensionToLanguage: { ".py": python }
    - id: lsp-tools
      name: "@deepseek-ai/dsh-tool-lsp"
```

实测（`lsp` 工具，均为真实语言服务器返回）：

```
goToDefinition(App@rtt-web/src/main.tsx:19:7)        → rtt-web/src/App.tsx:24:25
findReferences(App)                                  → App.tsx:24:25 / main.tsx:3:8 / main.tsx:19:6
hover(createRoot)                                    → (alias) function createRoot(...): Root
goToDefinition(BillingDao@rtt-api/app/billing/service.py:8) → rtt-api/app/billing/dao.py:54:7
hover(BillingService)                                → class BillingService(dao: BillingDao | None = None)
```

限制（写方案时必须考虑）：

1. `dsh-tool-lsp` 只暴露 **4 个 operation**：`goToDefinition / findReferences / goToImplementation / hover`，**没有 symbols / diagnostics / completion**；
2. 它是**模型工具**，走 host 工具管道，浏览器调不到；
3. provider 每个 workspace 一个 server 进程，查询瞬开（`didOpen → 请求 → didClose`），同一 server+workspace 串行；
4. provider **不沙箱**语言服务器，server 继承 host 的 fs/subprocess 权限；查询源必须在 workspace 内；
5. `ctx.lsp` 的 op 集合**封闭**：README 明确"没有 JSON-RPC 逃生口"，新增操作是 seam/provider/tool 的编译期变更。`documentSymbol` 因此不可达，大纲必须另起一条（见 §6）；
6. 浏览器到 `ctx.lsp` 没有现成通道：`dsh-tool-lsp` 是模型工具，只在 host 工具管道里可达；
7. java 需要另装 `jdtls` 并在 `servers` 里加一条（`command: jdtls`、`args: [-data, <cache dir>]`、`extensionToLanguage: { ".java": java }`）；本机 Java 21 已有，jdtls 未装；
8. `typescript` 必须钉 **5.x**：TypeScript 7（原生移植）没有 `lib/tsserver.js`，`initializationOptions.tsserver.path` 指过去会让 tssls 启动即失败（`Could not find a valid TypeScript installation`）；
9. `.js` 的语义能力依赖项目配置：同文件内跳转/悬停开箱可用，**跨文件**需要工作区有 `jsconfig.json`（或 tsconfig）且 `allowJs: true` 覆盖到该文件；否则 tsserver 只会把 import 当成未解析绑定。

## 3. 需求

| 优先级 | 能力 | 说明 |
|---|---|---|
| P0 | Cmd+Click 跳定义 | 跳转后在**新 tab** 打开并定位到行；保留当前 tab |
| P0 | 行列换算正确 | 点击位置换算成 UTF-16 行列，与 LSP 一致；折行、制表符、多字节字符都不错位 |
| P1 | hover 显示类型/签名 | 浮层展示，纯只读 |
| P1 | 面包屑 + 大纲 | 符号树来自 `documentSymbol`（seam 不提供，需自建 client，见 §6 M3） |
| P2 | 引用列表 | `findReferences` 结果面板，可点击跳转 |
| P2 | 当前文件搜索 / 折叠 | A×E 之后由 CodeMirror 6 扩展提供 |
| 非目标 | 编辑、重命名、格式化 | 保持只读；写操作继续走 agent 的 `edit` / `lsp_rename`（有审批链） |

## 4. 方案空间

| 方案 | 落点 | 得到什么 | 代价 | 工作量 |
|---|---|---|---|---|
| **A. 接管代码渲染器** | `documentPreviews` `extension` 档 | 预览里的一切（点击、hover、面包屑、折叠、搜索） | 自担分页/滚动/复制/换行/主题；高亮由引擎提供 | 3–5 天（A × E 合计） |
| **B. 新 tab 类型工作台** | `sidebarRightTabs.register` | 左树 + 右编辑器 + 大纲的独立布局 | 文件列表/布局/状态全自管；与现有预览流两套 | 1–2 周 |
| **C. DOM 增强** | 在 `[data-code-preview]` 上挂捕获阶段 click | 最快拿到 Cmd+Click | 依赖内置 DOM，升级易脆；做不了大纲/折叠 | 0.5–1 天 |
| **D. 外挂编辑器** | `open-in-app`（只到文件，不到行） | 真 IDE，零重写 | 离开 DSH；定位到行要另写 host 路由 | 打开文件 0 成本；带行 1–1.5 天 |
| **E. Monaco/CodeMirror 内嵌** | A 的**引擎**（无独立落点），挂在 A 的 `extension` 档 | 只解决渲染：折叠、文件内搜索、虚拟滚动、精确行列坐标 | 包体积（Monaco ~5MB、需 worker；CodeMirror 6 小一个量级）、主题映射；语义仍需 host 暴露面 | 已计入 A；改选 Monaco 再 +2–3 天 |

### 4.1 选型要点

- **A 与 C 的区别只在渲染器归属**：C 复用内置视图、A 自己画。C 是应急手段（默认不做），A 会替换它，二者共用同一个暴露面。
- **B 不建议**：除非目标是"DSH 里再开一个独立代码工作台"，否则会把"预览"和"工作台"做成两套并行体验。
- **E 没有独立落点**：内嵌编辑器要先选 A 或 B 才谈"挂在哪"，最自然的是 A 的 `extension` 档。所以 E 是 A 的可选**引擎**，不是与 A 并列的方案。
- **引擎默认 CodeMirror 6**：无 worker 依赖、体积比 Monaco 小一个量级、主题可直接映射 `--dsw-alias-*`；Monaco 只买"VS Code 观感"，代价是 ~5MB、worker 资源路径与自建主题映射。
- **E 只买渲染，不买语义**：`goToDefinition`、hover、引用列表仍要经 host 暴露面，所以那部分仍然最先做。
- **D 是兜底**：预览头已有 open-in-app 的分体按钮，能"用 VS Code 打开"，但请求体只有 `{ path, action?, application? }`，**没有行列**；带行定位要另写一条 host 路由（spawn 编辑器 CLI 的 `-g`），1–1.5 天。作为 M0 副产品时只承诺"打开文件"。

### 4.2 选型结论

**采用 A × E（CodeMirror 6）：A 定落点，E 定引擎。C 默认不做（仅作应急），B 不做，D 只做 M0 副产品。**

| 方案 | 判决 | 决定性理由 |
|---|---|---|
| **A × E** | **采用** | 唯一同时给出 Cmd+Click、hover、折叠、文件内搜索与精确行列的形态；高亮交给 CodeMirror 6，不再手写 |
| **C** | 默认不做（应急） | 0.5–1 天把 P0 提前拿到，但依赖内置 DOM、注定被 A×E 替换；只在 A×E 推迟超过两周时启用 |
| **B** | 不采用 | 1–2 周换来与预览并行的第二套体验，除非目标是"DSH 内的独立代码工作台" |
| **D** | 仅副产品 | 打开文件 0 成本；带行定位要另写路由，且体验离开 DSH |
| **E（单独）** | 不成立 | 没有独立落点，必须先选 A；单独做就退化成 B |

三条判断依据：

1. **语义先于渲染**：A、C、E 共用同一个暴露面，暴露面不通三条路都走不了，所以层 0 必须最先做。
2. **渲染不手写**：A 的收益来自"接管落点"，不来自"自己画高亮"；高亮、折叠、搜索交给 CodeMirror 6，成本才落在 3–5 天，而不是两三周。
3. **先窄后宽**：M1 只接 `.ts/.tsx/.js/.py/.java`，其余后缀留在内置渲染器，用回归面换上线速度。

改选条件（满足任一条就别按上表走）：

- 目标是"我自己读代码更顺手"，而不是"在 DSH 里读代码" → 直接做 D 的带行版本（1–1.5 天），A/C/E 全部取消；
- 必须有大纲且不接受自建 LSP client → 只做应急 C 顶 P0，等上游扩 seam，不要启动 A×E；
- 需要多文件树、全局搜索、终端联动 → 那是 B 的边界，不要再叠加在 A 上。

## 5. 推荐架构

三层，逐层依赖，互不耦合：

```
┌─ 层 2 · E：CodeMirror 6（只读引擎）──────────────┐
│  折叠 / 文件内搜索 / 精确行列 / 分页 append        │
└───────────────┬──────────────────────────────────┘
                │ 同一 React 视图
┌─ 层 1 · A：接管代码视图（documentPreviews）──────┐
│  点击 / hover / 跳转 / 面包屑                     │
└───────────────┬──────────────────────────────────┘
                │ HTTP（connection 判定）
┌─ 层 0 · 暴露面（host）────────────────────────────┐
│  webServer 路由 → ctx.lsp.query(op, {path,line,char}) │
└──────────────────────────────────────────────────┘
```

### 5.1 层 0：暴露面（约 100–150 行）

- 用 `ctx.webServer` 注册路由，**每条路由先问 `ctx.connection` 是否拒绝**，照 `dsh-host-open-in-app` 的模式；不要自己发明 session 鉴权；
- **workspace 根从 Session 解析，不要用 `ctx.agents.get()`**：空闲会话没有活跃 Agent（返回 undefined），而预览恰恰是在没有 turn 运行时打开的。先取 `ctx.sessions.get(id)`（live）配 `ctx.workingDirectory.get(session)`；冷会话退到 `ctx.sessionQuery.filterSessions([{ kind: 'id', values: [id] }])` 读 `header.cwd`；
- 入参 `{ sessionId, filePath, line, character }`（1-based UTF-16，和工具一致）；
- 出参 `{ targets: [{ filePath, line, character }] }`，空结果返回 `targets: []`（不是错误）；
- 白名单 operation：只有 `goToDefinition` / `hover` / `findReferences`，禁止透传任意 LSP 方法（seam 本身也透传不了）；
- 错误码沿用 `LspError` 家族（`LSP_UNAVAILABLE` 等）直接映射 HTTP 4xx/5xx；
- **不要**走 typert `@Remote`：client 命名空间清单构建期固定，见 §2.1 注。

### 5.2 层 1：A（接管代码视图）

- 注册 `documentPreviews.register({ id, extensions, priority: 'extension', loading: 'text-pages', wrap: true, sourceLines: false, title })`，正文注册在同 id 的 keyed slot `sidebar.right.tab.document`；**先接 `.ts/.tsx/.js/.py/.java`**，其余后缀继续走内置渲染器，后续按需再扩；
- 三个字段不能漏：`loading: 'text-pages'` 保持分页读取；`wrap: true` 才吃得到换行偏好；`sourceLines` 必须为 **`false`**——CM 是虚拟化渲染，没有 `[data-textpreview-line]` 锚点，置 `true` 会让框架的跳行永远不回答、并连带禁用滚动位置恢复；改为 body 自己从 `useTabInfo().tab.navigation.params.line` 取行号滚动；
- 内置渲染器仍留在查看器下拉里，等于自带回退开关；
- body 要自己补上 `CodeBlock` 现在承担的东西：行号、复制按钮、换行开关（高亮由 CodeMirror 提供）；tab 头（标题、查看器下拉、open-in-app 按钮）由内置 `text` 类型保留，不需要迁移；
- 跳转一律 `destination: 'sidebar'`（新 tab，不替换当前），目标已打开时 `revealIfOpened`；
- 面包屑（对齐 VS Code）：body 顶部按路径分段渲染，**每级目录可点**，点击列出该目录的**同级项**（父目录内容，当前段高亮），点夹子只在弹层内**就地展开/折叠**，点文件直接打开；点击文件名打开符号菜单（同 Lezer 大纲，已去掉重复的末尾 `…` 按钮）。注意：tab 头部那行绝对路径属于内置预览的固定头部，body 插件改不了，所以交互面包屑放在编辑区顶部；
- 加载态：请求期间 `cursor: progress`，失败静默 + console 警告（不弹窗打断阅读）。

### 5.3 层 2：E（CodeMirror 6）

- 只读：`EditorState.readOnly` + `EditorView.editable: false`；行号、折叠、搜索用官方扩展；
- 换行：把现有 `wrap` state 映射到 `EditorView.lineWrapping`；
- 主题：映射 `--dsw-alias-*`，不写死颜色；亮/暗切换必须跟宿主；
- **分页是最大成本**：把 `DocumentTextPage { offset, text, lines }` 增量 append 进文档，保持 `scrollTop` 与折叠状态；不要改成整文件读取；
- 折叠：依赖 Lezer 语法树，`.ts/.tsx/.js/.py/.java` 都有 grammar；其他语言没有时退化为按缩进折叠，或不开折叠；
- 坐标：CM6 的 `posAtCoords` 直接给 UTF-16 偏移再换算行列，**不再需要基于行高的浮点换算**；
- 打包形态（已定）：esbuild 打成**单个 classic script**（`dist/client.js`，minify 后 ~540KB），由 `window.__ModuleLoader__.load({ id, factory(require) })` 注册；`require` 只认平台模块表 + 已注册 factory，**不支持相对路径与动态 chunk**，所以不拆分、不做懒加载；
- 主题：容器用 `--dsw-alias-bg-document-preview` / `-label-document-preview` / `border-l1`，语法色用插件自己的 `--cv-*`，按 `body[data-ds-dark-theme]` 切亮暗；
- 大纲（M3 定案）：走 **Lezer 语法树**而不是 `documentSymbol`——seam 不提供该 op，自建 LSP client 会多一套 server 进程；`syntaxTree(state)` 足够给出顶层符号、方法与嵌套层级，面包屑用同一棵树。

### 5.4 可选渲染器：Monaco（已移除）

> **2026-12-27 注释：Monaco 已从插件移除，本插件只用 CodeMirror 6。** 已删除 `src/client/monaco.js`、`monaco-editor` 依赖、host 的 `/plugin/code-viewer/monaco/vs/*` 静态路由，以及 harness/accept 中的 Monaco 测试；`documentPreviews` 只注册一个 CodeMirror 定义。以下原设计保留为历史记录。

同一个文件可以选择两种渲染器，都在 `extension` 档、共享同一套语义能力；注册顺序决定默认（CodeMirror 在前）。

| 渲染器 | 加载方式 | 特点 |
|---|---|---|
| **CodeMirror 6** | 打进 `dist/client.js`（~547KB） | 无 worker；折叠、搜索、主题直接吃 `--dsw-alias-*` |
| **Monaco** | 按需从宿主路由 `/plugin/code-viewer/monaco/vs/*` 取 AMD 构建 | 只在切到 Monaco 时才下载 loader/核心/worker；主题以 `vs`/`vs-dark` 为基底、背景与前景用宿主 token |

- Monaco 的 AMD 构建由 host 半从 `node_modules/monaco-editor/min/vs` 提供，**同源 worker**（`base/worker/workerMain.js`），不依赖任何 CDN；路由有 traversal 防护，只读、immutable 缓存。
- 语义能力（Cmd+Click / hover / 引用）仍走同一批 host 路由，所以两种渲染器行为一致；大纲与面包屑用 Lezer 从文本解析，与渲染器无关。
- 代价：`monaco-editor` 作为依赖（磁盘 ~17MB），首次切换时下载数 MB；主 bundle 不受影响。
- 失败兜底：Monaco 加载失败时 body 显示错误提示，切回 CodeMirror 即可。

### 5.5 目录形态

```
plugins/dsh-code-plugin/
  package.json             # exports ./client；dsh.client { platform: web, inject: [...] }
  cordis.patch.yml         # insert: code-viewer 行
  index.js                 # 层 0：webServer 路由 + ctx.lsp（health / definition / hover）
  src/client/entry.js      # 注册 __ModuleLoader__ factory，注入 React/ReactDOM
  src/client/plugin.jsx    # 组装：CodeMirror definition + body 注册、样式/词典生命周期
  src/client/body.jsx      # 正文：引擎生命周期、请求、chrome 状态
  src/client/codemirror.js # 引擎 a：CodeMirror 6（只读/主题/折叠/搜索/换行）
  src/client/requests.js   # 路由、地址、目录列举（唯一 wire 词表）
  src/client/chrome.jsx    # 面包屑、菜单、hover 浮层、引用面板（纯展示）
  src/client/context.js    # 宿主 React 绑定
  src/client/outline.js    # M3：Lezer 符号树
  scripts/build.mjs        # esbuild → dist/client.js
  dist/client.js           # 已构建产物（宿主只读已构建 bundle）
```

## 6. 里程碑

| 里程碑 | 内容 | 验收 | 估时 |
|---|---|---|---|
| M0 | 层 0：webServer 路由 + `/health` | `curl` 带/不带连接分别 200/401；`definition` 返回 `rtt-web/src/App.tsx:24:25`；预览头能用 VS Code 打开该文件（不带行） | 0.5 天 |
| M1 | A × E：CodeMirror 6 接管 `.ts/.tsx/.js/.py/.java` | 折叠、文件内搜索、换行、滚动位置与内置一致；其他后缀不受影响 | 3–5 天 |
| M2 | hover 浮层 + 引用列表 | hover 显示类型签名；引用面板可点击跳转 | 1–2 天 |
| M3 | 大纲 + 面包屑（Lezer 语法树） | 顶层符号/方法可跳转；面包屑跟随光标；Java/TS/Python 都有 grammar | 已含在 M1 |

到"跳定义 + hover + 折叠 + 文件内搜索"约 **5–7 天**（M0 + M1 + M2，含 jdtls 配置；Java 首次查询慢属正常）。

**应急**：若 A×E 因故推迟超过两周，可临时上 C（DOM 增强，0.5–1 天）顶 P0，M1 落地后删除；默认不做。

M3 的大纲**不能靠扩 `ctx.lsp`**：seam 的四个 op 是封闭联合，没有 JSON-RPC 透传，`dsh-lsp` / `dsh-lsp-stdio` / `dsh-tool-lsp` 都在 `app.asar` 里，插件改不了。因此改走 **Lezer 语法树**：不新起进程、离线可用，代价是只覆盖有 grammar 的四种语言，且不做跨文件语义（那是 LSP 的活）。

## 7. 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| 内置预览 DOM 变更 | 应急 C 失效 | 正式路径不依赖 DOM；若启用应急 C，升级时重跑冒烟 |
| 坐标换算漂移 | 跳错行 | CM6 的 `posAtCoords` 直接给 UTF-16 偏移，不依赖行高；补折行、制表符、多字节字符用例 |
| 客户端插件体积 | 启动变慢 | CodeMirror 的打包形态待定（见 §9 第 5 条）：能懒加载就懒加载；不用 Monaco，除非确有"VS Code 观感"需求 |
| 语言服务器权限过大 | 读任意文件 | provider 已限制查询源在 workspace 内；host 路由再校验一次 session 与路径 |
| LSP 进程常驻 | 内存 | provider **没有 idle 回收**（没有 `idleTimeoutMs`）：进程按 `(server, workspace)` 池化，只在服务释放时退出。控制 server 数量与工作区数，或向上游提需求 |
| 源文件超过 4MB | 点击报错 | `maxDocumentBytes` 默认 4MB，超限在启动服务器前失败；客户端静默降级为纯文本浏览 |
| 无 provider 的语言 | 点击无效 | 只配置了 ts/tsx/js/py/java；`.go/.rs` 等返回 `LSP_UNAVAILABLE`，静默忽略，不弹窗 |
| 跳转目标在工作区外 | 寻址可能失败 | provider 允许结果指向工作区外（`node_modules`、`lib.d.ts`）；用 `fileAddressFor` 验证，失败时降级为"在 VS Code 打开" |
| 分页 append 破坏滚动/折叠 | 大文件跳行错位 | 增量 append + 保 `scrollTop`；补 >1MB 文件用例 |
| 折叠依赖 Lezer grammar | 非 ts/tsx/js/py/java 没有折叠 | 只对这些后缀承诺折叠，其余退化为缩进折叠 |
| Java 语言服务器（jdtls） | 首查慢、导入失败 | JVM 冷启动加项目 import，首次查询可能数十秒；provider 以 session workspace 为根，Maven 多模块要确认能 import，不行就用子目录作 workspace |
| D 无行号 | "在 VS Code 打开"不定位 | 只承诺打开文件；带行需求单独立项 |
| 升级破坏契约 | 插件不可用 | 版本对齐 `0.2.2-rc.5` 起步；升级前跑 M0 与 M1 冒烟 |

## 8. 验证方式

### 8.1 已执行（2026-12-03）

| 验证 | 命令/位置 | 结果 |
|---|---|---|
| host 三条路由已注册且被信任闸门拦住 | `curl /plugin/code-viewer/{health,definition,hover}` | 均 **401**；未知路径 **404** |
| LSP seam 在本 workspace 可用 | `lsp(goToDefinition, apps/desktop/src/main.tsx:8:6)` | → `main.tsx:3:10` |
| host 组合了客户端 bundle 行 | `/plugins/??dsh-code-plugin/client.js&rev=<rev>` | **200**，`text/javascript`，554KB |
| 客户端行为（含 CM 挂载/跳转/hover/引用/大纲/跳行） | `cd plugins/dsh-code-plugin && npm test`（Playwright + 真 Chromium，替代 DSH 页面注入 loader/react/slots） | **19/19 通过** |
| 真实 DSH 页面验收 | 临时 profile 起 `dsh web`，Playwright 打开工作区文件 `rtt-web/src/main.tsx`（脚本 `test/accept-page.mjs`） | CodeMirror 接管成功；Cmd+Click `App` → `definition` 200 → 新 tab `App.tsx:24`；hover 浮层显示 `const isLoggedIn: boolean`；Alt+Click 列出 4 条引用；大纲 8 个符号 |

### 8.2 页面内验收（需一次页面刷新）

1. `plugin_manager list_plugins` 中 `lsp / lsp-stdio / lsp-tools / code-viewer` 均 `active`； 中 `lsp / lsp-stdio / lsp-tools / code-viewer` 均 `active`；
2. 打开 `rtt-web/src/main.tsx`，Cmd+Click `App` → 新 tab 打开 `rtt-web/src/App.tsx` 且定位 24 行；
3. 打开 `rtt-api/app/billing/service.py`，Cmd+Click `BillingDao` → `billing/dao.py:54`；
4. 点击折行视图里第 30 行的中间位置 → 命中行列与光标一致；含中文与制表符的行不错位；
5. 断网/服务未启动时点击 → 静默失败，无未捕获异常；
6. 打开 >1MB 的 `.ts`，滚到底触发分页 → 行号连续、滚动位置不跳、折叠状态不丢；
7. 切亮/暗主题 → 编辑器配色跟 `--dsw-alias-*`，无写死颜色；
8. 大纲单独验收：自建 client 能返回顶层符号，或降级面包屑只显示缩进层级；
9. 聊天里点 `path:24` 链接 → 预览仍定位并高亮第 24 行（守 `sourceLines` / `loading` 两个字段的回归）；
10. `.go/.rs/.json/.md` 行为不变；查看器下拉能把 `.ts` 切回内置渲染器；
11. 在编辑器里输入、粘贴 → 内容不变（`readOnly` + `editable: false`）；
12. 点 `.go` 里的符号 → 静默失败，无未捕获异常（无 provider 的降级）；
13. 点 `node_modules` 里的符号 → 目标能打开，或按约定降级为"在 VS Code 打开"；
14. hover 浮层出现/消失与内容正确，引用面板可点击跳转；
15. >4MB 的 `.ts` 点击 → 结构化失败，不卡死；
16. 打开一个 `.java`，Cmd+Click 类型/方法 → jdtls 返回定义（首次查询允许数十秒），折叠与高亮可用。

## 9. 未决问题

1. **接管范围**：起步 `{.ts,.tsx,.js,.py,.java}`，其余后缀后续按需扩；每加一种语言要同时补上 Lezer grammar（折叠/高亮/大纲）与一个 language server（语义）。
2. **语义深度**：definition/hover/references 由现有 seam 覆盖；diagnostics 不在 seam 里，暂不做。
3. **是否发到社区**：只自用，还是按 dsh-market 规范打包（manifest、locale、图标、详情页）。

### 9.1 已定决策（实施期结论）

- **打包形态**：esbuild 单文件 classic script（~540KB），经 `window.__ModuleLoader__.load` 注册；`require` 只认平台模块表，无相对路径/动态 chunk，故不拆分。
- **地址编码**：`dsh-resource://file/session/<enc sessionId>/<enc path>`，按段 `encodeURIComponent`；绝对路径保留前导 `/`；行号只走 `params.line`，不拼进地址。
- **工作区外目标**：`workspaceFiles.read` 允许读工作区外，地址按绝对路径构造即可；寻址失败时降级为"在 VS Code 打开"。
- **hover 呈现**：自绘 fixed 浮层（未用 CM `hoverTooltip`），颜色直接吃宿主 token，位置按鼠标坐标。
- **大纲路径**：Lezer 语法树，不新起 LSP client；只覆盖有 grammar 的语言。
- **跳行归属**：`sourceLines: false`，body 自己按 `tab.navigation.params.line` 滚动；目标行未加载时先触底触发分页。
- **渲染器**：只注册 CodeMirror 一个 definition（同后缀、`extension` 档）；Monaco 已在 2026-12-27 移除。
- **workspace 解析**：Session 是权威，不是 Agent——空闲会话 `agents.get()` 为空，必须走 `sessions.get()` / `sessionQuery.filterSessions()` 拿 `header.cwd`。
- **面包屑归属**：内置预览的 tab 头部路径是只读的固定行，插件只能在 body 内自绘交互面包屑；目录列举复用 `remote.workspaceFiles.list`，符号菜单复用 Lezer 大纲。面包屑被注入到预览头部占位：隐藏框架路径行，在它的位置挂一个独立 React root，从而保持“一行路径 + 正文”的布局。
- **面包屑交互**：点路径段列出父目录的同级项并高亮当前段；弹层内点文件夹就地展开/折叠（不替换弹层）；点文件打开。
- **终端入口**：查看器下拉右侧的终端图标调用 `tab.actions.openTab('terminal', {})` 在当前格开终端 tab。宿主的打开参数只有 `paneId`/`preferNewPane`/`revealIfOpened`/`replaceTab`，**没有插入位置**；`openContent` 对非替换 tab 一律追加到格尾，因此“紧挨当前 tab 插入”需要宿主新增 `insertAfter` 一类能力。DSH 的终端只注册在右侧栏（宿主只有 `sidebar`/`float` 两种），**没有底部 dock**，所以无法“在底部打开”；要做底部面板需要宿主提供 bottom host，或在正文里自绘 xterm 并直连 terminal Remote（等于重写终端，未采纳）。
- **符号跳转**：大纲带 `line` + 符号名 `column`；点击把光标放到符号名、目标行贴顶（`y:'start'` / `getTopForLineNumber`），不整行选中。
- **Cmd 悬停**：按住 Cmd/Ctrl 时给指针下的标识符加下划线（`--dsw-alias-link` 色）并显示手型光标；松开即清除，且期间不弹 hover。
- **hover 外观**：对齐 VS Code hover widget——直角、无阴影、4px/8px 内边距、最大 640px×50vh；围栏代码块等宽无底色、`---` 渲染为分隔线。

## 10. 附录：复现命令

```sh
# 已装包
ls ~/.dsh/profiles/desktop/node_modules/@deepseek-ai | grep lsp
ls ~/.dsh/profiles/desktop/node_modules/.bin | grep -E "typescript-language-server|pyright"

# 挂载状态（在 DSH 会话里）
plugin_manager.list_plugins(offset=100, limit=100)

# host 侧能力自测（在 DSH 会话里）
lsp({ operation: "goToDefinition", file_path: "rtt-web/src/main.tsx", line: 19, character: 7 })
```
