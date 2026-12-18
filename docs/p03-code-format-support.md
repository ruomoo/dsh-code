# p03 · 代码文件格式支持盘点与扩展方案

本文回答两个问题：**现在支持哪些代码格式；剩下的怎么补**。
原则与 p01 一致：能复用宿主能力的复用宿主，不写死；视觉与 DSH 主题一致；每种格式要成体系（预览 + 高亮/折叠 + 大纲/面包屑 + 语义）。

## 1. 现状盘点（按扩展名）

判定标准：一个格式“支持” = 插件接管预览（`EXTENSIONS`）+ CodeMirror 有语法 + Monaco 有语言 + 可选 LSP 语义。

| 扩展名 | 预览接管 | CodeMirror 语法 | Monaco 语言 | LSP 语义 | 备注 |
|---|---|---|---|---|---|
| `.ts` `.tsx` | ✅ | ✅ lang-javascript | ✅ typescript | ✅ typescript-language-server | 已接入 `enable-lsp` |
| `.js` | ✅ | ✅ | ✅ javascript | ✅（同一 server） | |
| `.py` | ✅ | ✅ lang-python | ✅ python | ✅ pyright | |
| `.java` | ✅ | ✅ lang-java | ✅ java | ❌ 未配置 | 语法有、语义无 |
| `.md` `.markdown` | ✅ | ✅ lang-markdown | ✅ markdown | — | 另有渲染预览 + 大纲 |
| `.xml` `.svg` `.xsd` `.xsl` `.xslt` `.plist` | ✅ | ✅ lang-xml | ✅ xml | — | XML 家族 |
| `.json` `.jsonc` | ✅ | ✅ lang-json | ✅ json | ❌ 未配置 | JSONC 按严格 JSON 解析 |
| `.jsx` `.mjs` `.cjs` | ✅ | ✅ | ✅ javascript | ✅（同一 server） | P0 已登记 |
| `.html` `.htm` | ✅ | ✅ lang-html（已显式进 devDependencies） | ✅ html | — | P0 已登记 |
| `.css` `.scss` `.less` | ✅ | ✅ lang-css（已显式进 devDependencies） | ✅ css / scss / less | — | P0 已登记 |
| `.yml` `.yaml` | ❌ | ❌ | ✅ yaml | ❌ | 见 2.B |
| `.sh` `.bash` `.zsh` | ❌ | ❌ | ✅ shell | ❌ | 见 2.B |
| `.go` | ❌ | ❌ | ✅ go | ❌ | 见 2.B |
| `.rs` | ❌ | ❌ | ✅ rust | ❌ | 见 2.B |
| `.c` `.h` `.cpp` `.hpp` | ❌ | ✅/⚠️ lang-cpp 需装 | ✅ c/cpp | ❌ | 见 2.B |
| `.cs` | ❌ | ❌ | ✅ csharp | ❌ | 见 2.B |
| `.php` | ❌ | ✅/⚠️ lang-php 需装 | ✅ php | ❌ | 见 2.B |
| `.rb` | ❌ | ❌ | ✅ ruby | ❌ | 见 2.B |
| `.kt` | ❌ | ❌ | ✅ kotlin | ❌ | 见 2.B |
| `.swift` | ❌ | ❌ | ✅ swift | ❌ | 见 2.B |
| `.sql` | ❌ | ✅/⚠️ lang-sql 需装 | ✅ sql | ❌ | 见 2.B |
| `.toml` `.ini` | ❌ | ❌ | ✅ toml / ini | — | 见 2.B |
| `.lua` | ❌ | ❌ | ✅ lua | ❌ | 见 2.B |
| `.vue` `.svelte` | ❌ | ⚠️ lang-vue 需装 | ✅ vue（svelte 走 html） | — | 见 2.D |
| `Dockerfile` `Makefile` | ❌ | — | ✅ dockerfile / makefile | — | **无扩展名**，见 2.C |
| `.gitignore` `.env` | ❌ | — | ✅ plaintext 等 | — | 特殊文件名，见 2.C |

图例：✅ 已有；⚠️ 包存在但未接入/依赖未显式声明；❌ 缺。

> **LSP 列的 `—` 不是“不需要 LSP”**，而是“本插件当前没有规划/接入该语言服务器”的简写。
> 语法能力（高亮、折叠、大纲、面包屑）来自 Lezer grammar，**不依赖 LSP**；LSP 只补跨文件语义
> （Cmd+Click 定义、悬浮、引用）。这些格式大多有可用的语言服务器，只是没接：
> HTML/CSS/JSON → `vscode-langservers-extracted`；YAML → `yaml-language-server`；
> TOML → `taplo`；Dockerfile → `dockerfile-language-server-nodejs`；XML → `lemminx`；
> Markdown → `marksman`；Vue → Volar；Svelte → `svelte-language-server`。
> INI、Makefile、`.gitignore`、`.env` 没有主流服务器。

**当前 LSP 只配了两类**（见 profile 的 `lsp-stdio.servers`）：

- `typescript` → `typescript-language-server`（`.ts/.tsx/.js`）
- `python` → `pyright-langserver`（`.py`）

其余语言即使有语法高亮，也没有 Cmd+Click / 悬浮 / 引用。

## 2. 缺口分类

### A. 零依赖就能补（只差登记）——P0 已实施

样例文件：`plugins/dsh-code-plugin/examples/web/`（app.jsx、helper.mjs、legacy.cjs、index.html、fragment.htm、style.css、theme.scss、print.less，另附 README 说明每个文件看什么）。

这些格式的 CodeMirror 语法已经可用（或已是传递依赖），Monaco 侧也已支持，只缺：

1. `EXTENSIONS` 数组登记；
2. `src/client/monaco.js` 的 `MONACO_LANGUAGES` 映射；
3. `src/client/codemirror.js` 的 `LANGUAGES` 映射（`jsx`/`mjs`/`cjs` 已有）；
4. `test/harness.mjs` 的 scope suffix 断言。

| 扩展名 | CodeMirror 映射 | Monaco 映射 |
|---|---|---|
| `.jsx` | `javascript({ jsx: true })` | `javascript` |
| `.mjs` `.cjs` | `javascript()` | `javascript` |
| `.html` `.htm` | `html()`（`@codemirror/lang-html`） | `html` |
| `.css` | `css()`（`@codemirror/lang-css`） | `css` |
| `.scss` `.less` | `css()`（近似；严格需 lang-sass/lang-less 可选） | `scss` / `less` |

注意：`lang-html`、`lang-css` 目前在 `node_modules` 里只是**传递依赖**（随 lang-markdown 等），需要写进 `devDependencies`（与其它 `@codemirror/*` 一致，构建时打进 bundle，不进运行时依赖）。

### B. 需要新增语法包（高亮/折叠/大纲）

按使用频率分批。首发建议：**yaml + shell + sql + go + rust + toml/ini + dockerfile**。

| 扩展名 | 候选 CodeMirror 包 | Monaco 语言 id | 备注 |
|---|---|---|---|
| `.yml` `.yaml` | `@codemirror/lang-yaml` | `yaml` | 与 CI/K8s 配置强相关，优先 |
| `.sh` `.bash` `.zsh` | `@codemirror/legacy-modes/mode/shell` | `shell` | 官方无独立 lang-shell |
| `.sql` | `@codemirror/lang-sql` | `sql` | |
| `.go` | 需确认官方包；否则 `legacy-modes` | `go` | |
| `.rs` | `@codemirror/lang-rust` | `rust` | |
| `.c` `.h` `.cpp` `.hpp` | `@codemirror/lang-cpp` | `c` / `cpp` | |
| `.cs` | 需确认；否则 `legacy-modes` | `csharp` | |
| `.php` | `@codemirror/lang-php` | `php` | |
| `.rb` | 需确认；否则 `legacy-modes` | `ruby` | |
| `.kt` | 需确认；否则 `legacy-modes` | `kotlin` | |
| `.swift` | 需确认；否则 `legacy-modes` | `swift` | |
| `.lua` | 需确认；否则 `legacy-modes` | `lua` | |
| `.toml` | 需确认；否则 `legacy-modes` | `toml` | |
| `.ini` | `legacy-modes/mode/properties` | `ini` | |
| `.vue` | `@codemirror/lang-vue` | `vue` | 需嵌套 html/js/css |
| `.svelte` | 无官方；`lang-html` 近似 | `html` | 复杂表达式会不完整 |

> 包名以本地 `npm view` 结果为准（离线环境装不了，实施前先联网确认）。

### C. 特殊文件名（无扩展名）

文档预览注册按 `extensions` 匹配，`Dockerfile`、`Makefile`、`.gitignore`、`.env`、`Jenkinsfile` 这类**没有扩展名**或**点文件**不在能力范围内。

两条路：

1. 确认宿主 `documentPreviews.register` 是否支持 `filenames` / glob（需查宿主 API）；支持就登记，不支持则暂不支持，写入降级矩阵；
2. 或仅对这些文件用“按名称推断语言”做编辑器内部高亮（预览仍由宿主接管）——但拿不到我们的树/变更面板，不推荐。

### D. 语言服务器（语义能力）

要与 p02 的 LSP 方案一致：**插件只声明、profile 提供、enable-lsp 写入配置**。

| 语言 | 服务器 | 命令 | 备注 |
|---|---|---|---|
| Java | JDT LS | `jdtls` | 需要 JDK，配置较重 |
| Go | `gopls` | `gopls` | |
| Rust | `rust-analyzer` | `rust-analyzer` | |
| C/C++ | `clangd` | `clangd` | |
| C# | OmniSharp / csharp-ls | — | |
| PHP | `intelephense` | — | |
| Ruby | `solargraph` | — | |
| Kotlin | `kotlin-language-server` | — | |
| Lua | `lua-language-server` | — | |
| YAML | `yaml-language-server` | — | 也提供 schema 校验 |
| JSON | `vscode-json-languageserver` | — | 需确认 DSH 的 lsp-stdio 是否支持 |
| Bash | `bash-language-server` | — | |
| SQL | `sql-language-server` / `sqls` | — | |

这些服务器体积普遍很大（几十到几百 MB），**不建议随插件 dependencies 安装**；建议仍由 `enable-lsp` 检测并按需提示用户安装，`servers` 配置以 profile 为准。

## 3. 分阶段实现方案

### P0（零新增依赖，1 小时内）

- 登记 `.jsx`、`.mjs`、`.cjs`、`.html`、`.htm`、`.css`、`.scss`、`.less`；
- 把 `@codemirror/lang-html`、`@codemirror/lang-css` 写进 `devDependencies`；
- 补 `MONACO_LANGUAGES` 与 `LANGUAGES`；
- 更新 harness suffix 断言，构建 + 59 项测试。

**验收**：打开 `.jsx/.mjs/.cjs/.html/.css` 有高亮；TS/JS 的 LSP 照常工作；Monaco 切换后语言正确。

### P1（新增语法包，最常用 7 类）

- 安装并映射：`lang-yaml`、`legacy-modes`（shell/ini/properties）、`lang-sql`、`lang-cpp`、（go/rust 待确认包）；
- 补 `MONACO_LANGUAGES`：`yml/yaml/sh/bash/zsh/sql/go/rs/c/h/cpp/hpp/toml/ini`；
- 更新 harness、locales 不变；
- 评估 bundle 体积增量（每包几十 KB 级，可接受）。

**验收**：每类文件打开有高亮/折叠；`bundle size` 记录；大纲至少能识别函数/类节点（若 Lezer 节点名不同，补 `DECLARATIONS`/`NAME_NODES`）。

### P2（语言服务器，可选、按需）

- `enable-lsp.mjs` 扩展为“按语言检测”：`gopls`、`rust-analyzer`、`clangd`、`jdtls`、`yaml-language-server`、`bash-language-server` 等；
- 写入 `lsp-stdio.servers` 的 `extensionToLanguage`；
- 仍保持“缺服务器 → 仅语义降级，插件整体可用”。

**验收**：`Cmd+Click`/悬浮/引用在对应语言上生效；缺服务器时给出明确提示而非报错。

### P3（特殊文件名，可选）

- 调研宿主 `documentPreviews.register` 是否支持 `filenames`/glob；
- 支持则登记 `Dockerfile`、`Makefile`、`.gitignore`、`.env` 等；
- 不支持则明确记录为已知限制。

## 4. 风险与约束

| 风险 | 处理 |
|---|---|
| bundle 体积 | 每加一个 Lezer grammar 约 +50–150KB；P1 后复核 `dist/client.js` 体积并记录 |
| 大纲缺失符号 | 部分语法节点名不在 `DECLARATIONS`/`NAME_NODES` 中，需要逐个 grammar 补映射 |
| 语言服务器不可得 | 不内置、不进 `dependencies`，由 `enable-lsp` 检测并提示 |
| 宿主注册能力 | 无扩展名文件可能无法接管，先查 API 再决定 |
| 测试 | 每阶段更新 `test/harness.mjs` 的 suffix 断言；新增语言要加入 Monaco 映射验证 |
| 语义与语法不一致 | 例如 JSONC 按 JSON 严格解析、Svelte 用 html 近似——在文档标注“已知限制” |

## 5. 结论 / 建议排序

1. **先做 P0**：零成本补齐 `.jsx/.mjs/.cjs/.html/.css`，马上见效。
2. **再做 P1 的 yaml + shell + sql**：日常配置与脚本最高频。
3. **LSP（P2）按需推进**：优先 Go / Rust（若你团队常用），仍遵守“插件不内置服务器”的既定方案。
4. 特殊文件名（P3）视宿主 API 能力决定。

以上确认后，按阶段改代码并同步 harness、文档与 p02 的能力矩阵。
