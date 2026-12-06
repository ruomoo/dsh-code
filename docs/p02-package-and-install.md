# p02 · 依赖、构建与分发

本文说明 `@local/dsh-code-viewer` 依赖什么、怎么构建、怎么打包给其他人安装。

## 1. 依赖清单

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

### 1.2 浏览器侧

平台模块（由 DSH 的客户端模块表提供，不打包进插件）：

- `react`、`react-dom/client`
- `@deepseek-ai/dsh-client-ui-primitives`（复用宿主 `Toast`、刷新图标）

客户端插件注入（`package.json` 的 `dsh.client.inject`）：

- `@deepseek-ai/dsh-client-ui-sidebar-documentpreview`
- `@deepseek-ai/dsh-client-ui-sidebar-right`
- `@deepseek-ai/dsh-client-locale`

### 1.3 npm 依赖

| 类型 | 包 | 说明 |
|---|---|---|
| `dependencies` | `monaco-editor` | **运行时**：Monaco 的 AMD 构建（`min/vs`）由宿主路由从 `node_modules` 直接提供，约 81MB 安装体积 / `min/vs` 17MB |
| `devDependencies` | `@codemirror/*`、`@lezer/highlight` | CodeMirror 渲染器，**构建时**打进 `dist/client.js` |
| | `esbuild` | 打包器 |
| | `react` / `react-dom` | 仅类型与测试用（运行时用宿主提供的实例） |
| | `playwright` | 浏览器端 harness 测试 |

> 注意：Monaco 是唯一会显著增加安装体积的依赖；CodeMirror 全部被压缩进 716KB 的 `dist/client.js`。

## 2. 构建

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

## 3. 三种分发方式

### 方式 A：本地 link（当前开发方式）

profile 的 `package.json`：

```json
{
  "dependencies": {
    "@local/dsh-code-viewer": "link:/abs/path/to/plugins/dsh-code-viewer"
  },
  "dsh": { "profile": { "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "@local/dsh-code-viewer"] } }
}
```

- 改动源码后只需重建 + 重载插件，不用重装；
- 适合自己和团队内共享同一份 checkout。

### 方式 B：tarball（推荐给“其他人”）

```bash
cd plugins/dsh-code-viewer
npm pack             # 或 pnpm pack；生成 local-dsh-code-viewer-0.1.0.tgz
```

实测产物（`npm pack --dry-run`）：

```
cordis.patch.yml   230 B
dist/client.js     732.4 kB
index.js           42.0 kB
package.json       1.4 kB
总计 4 个文件，压缩包 259.4 kB，解压 776.0 kB
```

`monaco-editor` 不在包内，作为 dependency 由安装方拉取；CodeMirror 已打进 `dist/client.js`。

安装方：

```json
{ "dependencies": { "@local/dsh-code-viewer": "file:/path/to/dsh-code-viewer-0.1.0.tgz" } }
```

然后 `pnpm install`，并把 `@local/dsh-code-viewer` 加进 `dsh.profile.bundles`。

### 方式 C：私有 registry

1. 把 `name` 改成实际作用域（如 `@your-team/dsh-code-viewer`），去掉 `private: true`；
2. 建议补 `engines.dsh`（例如 `">=0.2.2-rc.5"`），声明兼容的 DSH 版本；
3. `npm publish`，安装方写正常版本号即可。

## 4. 安装步骤（交付给同事的完整流程）

1. **前置**：DSH ≥ 0.2.2-rc.5、Node（随 DSH 提供）、`git`；
   LSP 功能另需 `dsh-lsp` + `dsh-lsp-stdio` + `dsh-tool-lsp` 与对应 language server。
2. 在 profile 目录（如 `~/.dsh/profiles/desktop`）安装插件：
   ```bash
   pnpm add @local/dsh-code-viewer@file:./dsh-code-viewer-0.1.0.tgz
   ```
3. 在 profile 的 `package.json` 的 `dsh.profile.bundles` 里追加 `@local/dsh-code-viewer`。
4. 在 profile 的 `cordis.patch.yml` 里加：
   ```yaml
   - insert:
       - id: code-viewer
         name: "@local/dsh-code-viewer"
   ```
   （插件自带的 `cordis.patch.yml` 也是这段，二者内容需一致。）
5. 重启 DSH（或退出后重开），在「插件」页确认 `code-viewer` 已启用。
6. **验证**：
   - `curl -o /dev/null -w '%{http_code}' http://127.0.0.1:<port>/plugin/code-viewer/health` 应返回 **401**（未带凭据被栅栏拒绝，说明路由已注册）；
   - 打开任意文件预览：右上应出现编辑器切换、大纲、终端、刷新、文件树；
   - Cmd+Click 一个符号：应跳转；
   - 「变更」tab：应显示工作区变更，右键菜单五项可用。

## 5. 能力降级矩阵

| 缺失 | 表现 |
|---|---|
| 无 `lsp` 服务 | 编辑器正常；跳转/悬浮提示不可用 |
| 无 language server | 同上（服务在但无可用 server 时返回 `LSP_UNAVAILABLE`） |
| 无 `llm` 服务 | 提交被拒绝并提示「LLM 服务不可用」，不会用统计摘要凑数 |
| 无会话模型 | 同上，提示「未找到当前会话使用的模型」 |
| 非 macOS | 右键「在 Finder 中显示」返回 `unsupported`，其余正常 |
| 工作区非 git 仓库 | 变更 tab 显示「不是 git 仓库」，文件树无 git 装饰 |
| 无 `remote` 服务 | 自定义文件树不渲染，宿主自带导航可见（CSS 抑制不生效但不会报错） |

## 6. 发布前检查清单

- [ ] `node scripts/build.mjs` 通过（含 locale 校验）
- [ ] `node test/harness.mjs` 59/59
- [ ] `package.json` 的 `files` 覆盖所有运行时必需文件
- [ ] 版本号、`name`、`engines.dsh` 正确
- [ ] 在“干净 profile”（没有 link、没有 node_modules 缓存）里按第 4 节完整装一遍
- [ ] 上述验证 6 条全过

## 7. 可选优化（未实施）

1. **Monaco 瘦身**：现在整份 `min/vs`（17MB）通过路由外发，只用到 `typescript/javascript/python/java`。可只保留 `loader.js` + `editor/` + 这四种 `basic-languages`，或改成把 `min/vs` 拷进 `dist/` 并让 `files` 一并发布，减少安装体积；
2. **`engines.dsh` 声明**：目前没有，安装方无法在下错版本时得到明确报错；
3. **tarball 自动化**：可加 `pnpm pack` 到 release 脚本，并把 tarball 上传到内部分发位置。
