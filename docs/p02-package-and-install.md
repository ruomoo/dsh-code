# p02 · 依赖、构建与分发

本文说明 `@local/dsh-code-viewer` 依赖什么、怎么构建、怎么打包给其他人安装。

## 1. 依赖清单

> 术语：**宿主（host）** 指 DSH 桌面应用的主进程（Electron 的 Node 侧），它提供 Cordis 服务并运行插件的 `index.js`；**浏览器侧** 指应用内的渲染进程（Web 页面），运行插件的 `dist/client.js`。**宿主版本** 就是 DSH 应用版本（当前 `0.2.2-rc.5`），`dsh-lsp` 等官方包的版本必须与之匹配。

### 1.1 宿主侧（Node 进程）

插件通过 Cordis 的 `inject` 声明依赖，缺任何一个都会挂载失败：

| 服务 | 用途 | 是否必需 |
|---|---|---|
| `webServer` | 注册 `/plugin/code-viewer/*` 路由 | 必需 |
| `connection` | 请求信任栅栏（`requestRejection`） | 必需 |
| `lsp` | 定义跳转、悬浮提示 | 必需（能力可缺失） |
| `sessions` / `sessionQuery` | 从 sessionId 解析工作区、读会话事件 | 必需 |
| `workingDirectory` | 会话 cwd | 必需 |
| `clientModules` | 校验前端模块是否加载 | 必需 |
| `llm` | 生成语义化提交信息 | **可选**（子作用域获取，缺失不影响插件挂载） |

外部二进制：

| 命令 | 用途 | 缺失时表现 |
|---|---|---|
| `git` | 变更列表、diff、分支、提交、推送 | 变更相关功能不可用 |
| LSP server（`pyright` / `typescript-language-server` 等） | Cmd+Click、悬浮、引用 | 编辑器可用，跳转/悬浮提示不可用 |

### 1.2 LSP 依赖（已定方案）

`lsp` 是宿主服务：插件**只声明兼容范围**，具体版本由 profile 提供，因此 **DSH 升级时插件不需要重装**。

| 组成 | 归属 | 版本策略 | DSH 升级时 |
|---|---|---|---|
| `@deepseek-ai/dsh-lsp` / `-lsp-stdio` / `-tool-lsp` | profile | 插件只写 `peerDependencies: ">=0.2.2-rc.5 <0.3.0"`（optional） | profile 随宿主升级，插件不动 |
| `typescript` + `typescript-language-server` | 插件 `dependencies` | 语义化版本（与 DSH 无关） | 不受影响 |
| `pyright` | 插件 `dependencies` | 同上 | 不受影响 |
| composition 的 insert | profile 的 `cordis.patch.yml` | 无版本号 | 一次写入长期有效 |

**调用链路（插件不直连语言服务器）**

```
浏览器（渲染进程）
  CodeMirror / Monaco ── Cmd+Click / 悬浮
        │  HTTP  GET /plugin/code-viewer/definition|hover?sessionId&filePath&line&character
        ▼
┌─────────────────────── DSH 主进程（Node）───────────────────────┐
│                                                                 │
│  插件宿主 index.js                                              │
│        │  进程内  lspService.query({ operation, filePath,        │
│        │           position, workspaceRoot })                   │
│        ▼                                                        │
│  @deepseek-ai/dsh-lsp          ← 提供 ctx.lsp 服务 + provider 表 │
│        ▲  进程内  provider 注册 / 调用                           │
│  @deepseek-ai/dsh-lsp-stdio    ← 把语言服务器包装成 provider      │
│        │  ctx.subprocess.spawn(...)                             │
└────────┼────────────────────────────────────────────────────────┘
         │  跨进程  LSP over stdio（JSON-RPC）
         ▼
pyright-langserver / typescript-language-server（独立子进程）
```

| 通信段 | 是否跨进程 | 形式 |
|---|---|---|
| 浏览器 ↔ 插件 `index.js` | ✅ 渲染进程 ↔ 主进程 | HTTP（`webServer` 路由 + 信任栅栏） |
| 插件 ↔ `dsh-lsp` 服务 | ❌ 进程内 | `lspService.query(...)`（Cordis 服务） |
| `dsh-lsp` ↔ `dsh-lsp-stdio` | ❌ 进程内 | provider 注册与调用（同为宿主插件） |
| `dsh-lsp-stdio` ↔ 语言服务器 | ✅ 子进程 | stdio + JSON-RPC（`ctx.subprocess.spawn` 拉起） |

> **语言服务器不监听端口，也不提供 HTTP 接口**：LSP 规范支持 stdio 与 socket 两种传输，这里固定用 **stdio**（配置里的 `args: [--stdio]`）。宿主通过子进程的 stdin/stdout 管道收发 JSON-RPC，进程随宿主启动/退出，不占用任何 TCP 端口，也不对外暴露网络服务。

因此：**插件只依赖 `ctx.lsp` 服务，不关心语言服务器是哪种、怎么启动**；换语言服务器只改 `dsh-lsp-stdio` 的 `servers` 配置，插件代码不动。坐标在协议边界做 1-based ↔ 0-based 转换。

所谓“没有 LSP 服务”，指宿主进程里 **`ctx.lsp` 对象不存在**（profile 未装 `dsh-lsp`），插件调用会返回 `503 no language server is mounted`，而不是“连不上某个端口”。

**为什么不用 bundle、也不锁版本**：把 `dsh-lsp` 打进插件依赖或做一个与 DSH 同版本的 bundle，意味着 DSH 每次升级都要重装插件。改为 peer 声明后，只有 DSH 跨大版本（如 0.3）时才需要更新一次兼容范围。

**语言服务器随插件安装**：`typescript`、`typescript-language-server`、`pyright` 都在插件 `dependencies` 里，装完即具备 TS/JS/Python 语义能力（安装体积增加约 120–150MB）。

**激活需要一次性执行**（幂等，可重跑）：

```bash
node node_modules/@local/dsh-code-viewer/scripts/enable-lsp.mjs [profileDir]
```

脚本行为：

1. 从 profile 读取宿主 DSH 版本（`dsh-lsp` → `dsh-base` → `dsh-web-app`）；
2. 检测 profile 内已装的语言服务器（`typescript-language-server`、`pyright-langserver`、`typescript/lib/tsserver.js`）；
3. 缺 `lsp` 包时打印精确安装命令，如 `pnpm add @deepseek-ai/dsh-lsp@0.2.2-rc.5 …`；
4. 生成 `lsp` / `lsp-stdio` / `lsp-tools` 三段 insert（绝对路径），写入 `cordis.patch.yml`，写前备份 `.bak`；
5. 已存在 lsp 条目则直接退出。

**降级行为**：没有 LSP 时插件照常工作（编辑器、文件树、变更、提交、Markdown 预览都可用），只有跳转与悬浮提示不可用——`index.js` 已把 `lsp` 从必需 `inject` 改为可选子作用域。

### 1.3 浏览器侧

平台模块（由 DSH 的客户端模块表提供，不打包进插件）：

- `react`、`react-dom/client`
- `@deepseek-ai/dsh-client-ui-primitives`（复用宿主 `Toast`、刷新图标）

客户端插件注入（`package.json` 的 `dsh.client.inject`）：

- `@deepseek-ai/dsh-client-ui-sidebar-documentpreview`
- `@deepseek-ai/dsh-client-ui-sidebar-right`
- `@deepseek-ai/dsh-client-locale`

### 1.4 npm 依赖

| 类型 | 包 | 说明 |
|---|---|---|
| `dependencies` | `monaco-editor` | **运行时**：Monaco 的 AMD 构建（`min/vs`）由宿主路由从 `node_modules` 直接提供，约 81MB 安装体积 / `min/vs` 17MB |
| `devDependencies` | `@codemirror/*`、`@lezer/highlight` | CodeMirror 渲染器，**构建时**打进 `dist/client.js` |
| | `esbuild` | 打包器 |
| | `react` / `react-dom` | 仅类型与测试用（运行时用宿主提供的实例） |
| | `playwright` | 浏览器端 harness 测试 |

> 注意：Monaco 是唯一会显著增加安装体积的依赖；CodeMirror 全部被压缩进 716KB 的 `dist/client.js`。

## 2. 能力降级矩阵

| 缺失 | 表现 |
|---|---|
| 无 `lsp` 服务 | 编辑器正常；跳转/悬浮提示不可用 |
| 无 language server | 同上（服务在但无可用 server 时返回 `LSP_UNAVAILABLE`） |
| 无 `llm` 服务 | 提交被拒绝并提示「LLM 服务不可用」，不会用统计摘要凑数 |
| 无会话模型 | 同上，提示「未找到当前会话使用的模型」 |
| 非 macOS / Windows / Linux | 右键「在 Finder 中显示」按平台调用：macOS `open -R`、Windows `explorer /select,`、Linux `xdg-open <目录>`；任一失败只返回 `reason`，其余功能不受影响 |
| 工作区非 git 仓库 | 变更 tab 显示「不是 git 仓库」，文件树无 git 装饰 |
| 无 `remote` 服务 | 自定义文件树不渲染，宿主自带导航可见（CSS 抑制不生效但不会报错） |

## 3. 构建与打包

```bash
cd plugins/dsh-code-viewer
pnpm install          # 或 npm install
node scripts/build.mjs
```

`build.mjs` 做两件事：

1. 先跑 `scripts/check-locales.mjs`：8 份语言字典必须 key 完全一致，否则构建失败；
2. 用 esbuild 把 `src/client/entry.js` 打成单文件 IIFE `dist/client.js`（`MINIFY=0` 可关闭压缩）。

产物：

| 文件 | 作用 |
|---|---|
| `index.js` | 宿主侧 ESM，无需构建 |
| `dist/client.js` | 浏览器侧单文件 bundle（约 716KB） |
| `cordis.patch.yml` | 把宿主插件插入 composition 的补丁 |

测试：

```bash
node test/build-harness.mjs   # 构建测试页依赖
node test/harness.mjs         # 59 项浏览器断言
```

## 4. 安装与激活

**本插件不是 macOS 应用包，而是一个 npm 包**，安装进 DSH 的 profile 后由宿主加载。

| 项 | 内容 |
|---|---|
| 包内容 | 宿主 ESM（`index.js`）+ 浏览器 bundle（`dist/client.js`）+ composition 补丁（`cordis.patch.yml`） |
| 安装位置 | `~/.dsh/profiles/<profile>/node_modules/@local/dsh-code-viewer` |
| 运行方式 | 宿主侧作为 Cordis 插件加载；浏览器侧通过 DSH 的客户端模块加载器加载 |
| 升级方式 | 重装包版本 + 重启 DSH（浏览器侧刷新页面） |

### 4.1 安装形态与 profile

DSH 的插件不是装进应用包，而是装进 **profile** —— 一个 npm 工程目录：

```
~/.dsh/profiles/
├── desktop/                 # 桌面 App 用的 profile
│   ├── package.json         # 依赖 + dsh.profile.bundles
│   ├── cordis.yml           # composition 根（通常为空，靠补丁叠加）
│   ├── cordis.patch.yml     # 用户补丁层（LSP 条目写在这里）
│   ├── pnpm-lock.yaml
│   └── node_modules/        # 插件与依赖都在这里
└── web/                     # Web 版 profile（独立的一套）
```

> 下文用 **`<profile>`** 代指 profile 的**目录名**。桌面 App 上通常是 `desktop`，Web 版是 `web`；也可以用 `ls ~/.dsh/profiles` 查看本机实际有哪些。例如本机桌面端就是 `~/.dsh/profiles/desktop`。

DSH 启动时读取 profile：`dsh.profile.bundles` 决定加载哪些 bundle，`cordis.patch.yml` 叠加用户补丁，组合出本次运行的插件集合。因此：

- **安装插件 = 往 profile 里 npm 安装 + 改它的两份配置**；
- 「插件」页操作的其实就是这个 profile；
- profile 里有没有 `lsp` 服务，决定了插件的跳转/悬浮能力，与插件包本身无关。

### 4.2 安装入口

1. **DSH 桌面 App 的「插件」页** → 添加插件 → 安装第三方插件，支持 npm 包 / Git 仓库 / 本地目录；
2. **命令行**（在 profile 目录）：`pnpm add <spec>` 或 `dsh plugin add <spec>`；
3. **开发态 link**（当前本机方式）：`"@local/dsh-code-viewer": "link:/abs/path/plugins/dsh-code-viewer"`；改完源码后重建 bundle（`node scripts/build.mjs`）并重载插件即可，无需重装。

正式分发走 npm：发布到私有 registry 后安装方写普通版本号；没有 registry 时用 `npm pack` / `pnpm pack` 生成 tarball，安装方以 `file:./xxx.tgz` 安装。

### 4.3 安装与激活

装插件并不是每一步都要手敲命令——走「插件」页时大部分步骤由 DSH 代劳。两条路径二选一。

**路径 A：插件页（推荐，几乎全自动）**

1. DSH「插件」页 → 添加插件 → 安装第三方插件 → 填包名（或 Git/本地目录）；
2. DSH 自动完成：`pnpm add` 安装、写入 `dsh.profile.bundles`、应用包内 `cordis.patch.yml`；
3. 按提示重启 DSH；
4. **唯一需要手动的一步**：启用 LSP（因为要读宿主版本并写 profile 补丁）：
   ```bash
   node node_modules/@local/dsh-code-viewer/scripts/enable-lsp.mjs
   ```
   脚本幂等：按宿主版本检查 `dsh-lsp` 三件套，缺包时打印需要执行的 `pnpm add` 命令，并把 `lsp` 配置写进 profile 的 `cordis.patch.yml`。

**路径 B：命令行（CI、脚本化部署时用）**

```bash
cd ~/.dsh/profiles/desktop
pnpm add @local/dsh-code-viewer          # 1. 安装
# 2. 把包名加进 package.json 的 dsh.profile.bundles
node node_modules/@local/dsh-code-viewer/scripts/enable-lsp.mjs   # 3. 启用 LSP
# 4. 重启 DSH
```

**各步骤谁来做**

| 步骤 | 插件页 | 命令行 |
|---|---|---|
| 安装 npm 包 | 自动 | 手动 |
| 写入 `dsh.profile.bundles` | 自动 | 手动 |
| 应用包内 `cordis.patch.yml` | 自动 | 自动（bundle 机制） |
| 启用 LSP | **手动一次** | **手动一次** |
| 重启 DSH | 按提示 | 手动 |

**验证**

- `curl -o /dev/null -w '%{http_code}' http://127.0.0.1:<port>/plugin/code-viewer/health` 返回 **401**（未带凭据被栅栏拒绝，说明路由已注册）；
- 打开任意文件预览：右上应出现编辑器切换、markdown 开关、分支、终端、文件树；
- Cmd+Click 符号应跳转；「变更」tab 应列出工作区变更，右键菜单五项可用。

> 两个同名 `cordis.patch.yml` 的区别：插件包内的那份由 `dsh.bundle.patch` 自动应用，insert 插件自身；profile 的那份是用户补丁层，LSP 条目写在这里。

## 5. 发布前检查清单

- [ ] `node scripts/build.mjs` 通过（含 locale 校验）
- [ ] `node test/harness.mjs` 59/59
- [ ] `package.json` 的 `files` 覆盖所有运行时必需文件
- [ ] 版本号、`name`、`engines.dsh` 正确
- [ ] 在“干净 profile”（没有 link、没有 node_modules 缓存）里按 4.3 节完整走一遍
- [ ] 语言服务器与 `enable-lsp` 脚本在干净 profile 里跑通（4.3 节第 4 步）
- [ ] 上述验证 7 条全过

## 6. 附录：设计取舍与后续优化

### 6.1 为什么不做“bundle 包”

DSH 官方有 bundle 包范式（如 `@deepseek-ai/dsh-experimental-terminal-bundle`）：一个包在 `dependencies` 里带齐子插件，`cordis.patch.yml` 一次性 insert。

本插件**不采用**，原因是版本 lockstep：bundle 必须与 DSH 同版本发布，用户每次升级 DSH 都要重装。改用「peer 声明 + profile 提供 LSP」后，升级 DSH 不需要重装插件。语言服务器（`typescript-language-server`、`pyright`）与 DSH 版本无关，因此放在插件自身 `dependencies` 里。

### 6.2 其他可选优化

1. **Monaco 瘦身**：现在整份 `min/vs`（17MB）通过路由外发，只用到 `typescript/javascript/python/java`。可只保留 `loader.js` + `editor/` + 这四种 `basic-languages`，或改成把 `min/vs` 拷进 `dist/` 并让 `files` 一并发布，减少安装体积；
2. **`engines.dsh` 声明**：目前没有，安装方无法在下错版本时得到明确报错；
3. **tarball 自动化**：可加 `pnpm pack` 到 release 脚本，并把 tarball 上传到内部分发位置。
