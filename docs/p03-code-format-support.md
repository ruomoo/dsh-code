# p03 · 代码文件格式支持盘点与扩展方案

本文回答两个问题：**现在支持哪些代码格式；剩下的怎么补**。
原则与 p01 一致：能复用宿主能力的复用宿主，不写死；视觉与 DSH 主题一致；每种格式要成体系（预览 + 高亮/折叠 + 大纲/面包屑 + 语义）。

## 1. 现状盘点（按扩展名）

判定标准：一个格式“支持” = 插件接管预览（`EXTENSIONS`）+ CodeMirror 有语法 + 可选 LSP 语义。

> **2026-12-27 更新**：Monaco 渲染器已移除，插件只用 CodeMirror 6；表格中的 `Monaco 语言` 列仅保留作历史盘点。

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
| `.css` `.scss` `.sass` `.less` | ✅ | ✅ lang-css / lang-sass / lang-less | ✅ css / scss / less | — | P0 + P1；scss/sass 用 Lezer Sass grammar |
| `.yml` `.yaml` | ✅ | ✅ lang-yaml | ✅ yaml | ❌ | P1 已实施 |
| `.sh` `.bash` `.zsh` | ✅ | ✅ legacy-modes shell | ✅ shell | ❌ | P1 已实施 |
| `.go` | ✅ | ✅ lang-go | ✅ go | ❌ | P1 已实施 |
| `.rs` | ✅ | ✅ lang-rust | ✅ rust | ❌ | P1 已实施 |
| `.c` `.h` `.cpp` `.hpp` `.cc` `.hxx` | ✅ | ✅ lang-cpp | ✅ c / cpp | ❌ | P1 已实施 |
| `.cs` | ✅ | ✅ legacy clike csharp | ✅ csharp | ❌ | P1 已实施 |
| `.php` | ✅ | ✅ lang-php | ✅ php | ❌ | P1 已实施 |
| `.rb` | ✅ | ✅ legacy ruby | ✅ ruby | ❌ | P1 已实施 |
| `.kt` | ✅ | ✅ legacy clike kotlin | ✅ kotlin | ❌ | P1 已实施 |
| `.swift` | ✅ | ✅ legacy swift | ✅ swift | ❌ | P1 已实施 |
| `.sql` | ✅ | ✅ lang-sql | ✅ sql | ❌ | P1 已实施 |
| `.toml` `.ini` | ✅ | ✅ legacy toml / properties | ✅ toml / ini | — | P1 已实施 |
| `.lua` | ✅ | ✅ legacy lua | ✅ lua | ❌ | P1 已实施 |
| `.vue` `.svelte` | ✅ | ✅ lang-vue / html 近似（svelte） | ✅ vue（svelte 走 html） | — | P1 已实施 |
| `*.dockerfile`（如 `app.dockerfile`） | ✅ | ✅ legacy dockerfile | ✅ dockerfile | — | P1 已实施 |
| `.mk` `Makefile` `GNUmakefile` | ✅ | ✅ `codemirror-lang-makefile`（社区） | — | — | `.mk` 按后缀；Makefile/GNUmakefile 走无点文件名 pattern |
| `Dockerfile` `Dockerfile.*` `Makefile` `GNUmakefile` | ✅ | ✅ legacy dockerfile（Dockerfile） / `codemirror-lang-makefile` | ✅ dockerfile | — | **P3 已实施**：`sidebarRightTabs` 扩展类型 + `PlainFileView`，见 2.C |
| `.env` `.gitignore` `.gitattributes` `.editorconfig` `.npmrc` `.nvmrc` `.prettierrc` `.eslintrc` `.dockerignore` | ✅ | ✅ `env`→properties；其余纯文本 | ✅ `env`→ini；其余 plaintext | — | 点文件：文件名自带点，按后缀登记（见 2.C） |
| `.dart` `.scala` `.groovy` `.gradle` `.r` `.jl` `.hs` `.clj` `.erl` `.ml` `.fs` `.vb` `.pl` `.ps1` `.proto` `.diff` `.patch` `.glsl` `.m` `.mm` | ✅ | ✅ legacy-modes | 部分 ✅ | ❌ | 补漏已接入 |
| `.zig` `.nim` `.ex` `.exs` `.hcl` `.tf` `.tfvars` `.wgsl` `.bat` `.cmd` `.json5` `.mdx` `.astro` | ✅ | ✅ 社区 grammar（zig/nim/elixir/hcl/terraform/wgsl/batch/json5）；mdx→markdown、astro→html 近似 | 部分 ✅ | ❌ | 补漏已接入 |
| `Jenkinsfile` `Procfile` `.bashrc` `.zshrc` `.bash_profile` `.profile` `.npmignore` `.prettierignore` | ✅ | ✅ `.bashrc/.zshrc/...`→shell；Jenkinsfile→groovy；其余纯文本 | 部分 ✅ | — | `sidebarRightTabs` patterns + 点文件后缀，补漏已接入 |
| `.graphql` `.gql` | ✅ | ✅ `codemirror-graphql/cm6-legacy/mode.esm.js`（包根缺 index.js，走子路径 + StreamLanguage） | ✅ graphql | ❌ | 补漏已接入 |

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

> **状态**：预览接管与语法高亮已覆盖 P0、P1、P1 补漏、P3；大纲已覆盖全部带 Lezer grammar 的后缀（2026-12-27）。
> **2026-12-27 已移除 Monaco 渲染器，本插件只用 CodeMirror 6**。
> **“预览侧全部完成、只剩 LSP”仍不成立**：39 个 StreamLanguage 后缀没有语法树（无大纲/折叠），还有少量后缀边界 bug（见 2.E）。
> LSP 语义（D）未做，目前只接了 TS/JS + Python。

### A. 零依赖就能补 —— P0 已实施

已登记：`.jsx` `.mjs` `.cjs` `.html` `.htm` `.css` `.scss` `.less`，并把 `@codemirror/lang-html`、
`@codemirror/lang-css` 写进了 `devDependencies`（之前只是传递依赖）。`codemirror.js` 的
`LANGUAGES`、harness 的 suffix 断言同步更新。

样例：`examples/web/`（app.jsx、helper.mjs、legacy.cjs、index.html、fragment.htm、style.css、
theme.scss、print.less）。

### B. 需要新增语法包 —— P1 已实施（含补漏）

**官方 `@codemirror/lang-*`（devDependencies，打进 dist/client.js）**

| 后缀 | 包 |
|---|---|
| `.yaml` `.yml` | `lang-yaml` |
| `.sql` | `lang-sql` |
| `.go` `.rs` `.c` `.h` `.cpp` `.hpp` `.cc` `.hxx` | `lang-go` `lang-rust` `lang-cpp` |
| `.php` `.vue` `.less` | `lang-php` `lang-vue` `lang-less` |
| `.scss` `.sass` | `lang-sass`（2026-12-27 替换原 css grammar / legacy sass） |
| `.ts` `.tsx` `.js` `.jsx` `.mjs` `.cjs` | `lang-javascript` |
| `.py` `.java` `.md` `.xml` `.json` `.html` `.css` | 原有 |

**`@codemirror/legacy-modes`（StreamLanguage）**

`sh/bash/zsh`、`ruby/lua/swift/toml`、`ini(properties)`、`dockerfile`、`cs/kotlin`，
以及补漏：`dart scala groovy/gradle r julia haskell clojure erlang ocaml ml fsharp fs vb perl powershell
protobuf diff/patch glsl shader m/mm(objectiveC/Cpp)`。

**社区 Lezer grammar（devDependencies）**

`codemirror-lang-zig`、`codemirror-lang-nim`、`codemirror-lang-elixir`、`codemirror-lang-hcl`、
`codemirror-lang-terraform`、`@iizukak/codemirror-lang-wgsl`、`@exercism/codemirror-lang-batch`、
`codemirror-json5`、`codemirror-lang-makefile`；GraphQL 走 `codemirror-graphql/cm6-legacy/mode.esm.js`（包根缺 index.js，走子路径）；
`mdx` → markdown 近似，`astro` → html 近似。

样例：`examples/p1/`（yaml/shell/sql）、`examples/p1b/`（其余 P1 语言）、`examples/p1c/`（补漏）。

### C. 特殊文件名 —— P3 已实施

1. **点文件**：文件名自带点，`filename.endsWith("." + ext)` 成立，按后缀登记即可。已加：
   `env gitignore gitattributes editorconfig npmrc nvmrc prettierrc eslintrc dockerignore`
   `bashrc zshrc bash_profile profile npmignore prettierignore`。
   `.env.local` 这类双后缀不会被 `env` 匹配。样例 `examples/dotfiles/`。
2. **无点文件名**：`documentPreviews` 只有 `extensions`，认不出来。用 `sidebarRightTabs` 注册
   `priority: 'extension'` 的类型：
   - `patterns: ['Dockerfile', 'Dockerfile.*', 'Makefile', 'makefile', 'GNUmakefile', 'Jenkinsfile', 'Procfile']`
     （无分隔符的 pattern 按地址 basename 匹配、任意深度、大小写不敏感）；
   - `*.mk` 有后缀，直接登记 `mk` 进 `EXTENSIONS`；
   - 同 id body 是 `src/client/plain-file.jsx` 的 `PlainFileView`：`/read` 取文本后交给完整的
     `createCodeView`——面包屑、文件树、变更/终端按钮都在；因为不是 host document preview 的 frame，
    头部自绘了等价控件：换行、刷新、在默认应用打开（`remote.desktopFiles`）、文件树切换。
   - 样例：`examples/plain/`（Dockerfile / Makefile / build.mk / syntax.mk）、`examples/p1c/` 的 Jenkinsfile/Procfile。
   - 限制：只覆盖以上名字；`Jenkinsfile` 用 groovy；`Procfile` 纯文本。

### D. 语言服务器（语义能力）——未实施

要与 p02 的 LSP 方案一致：**插件只声明、profile 提供、enable-lsp 写入配置**。
DSH 只提供 `ctx.lsp` 这个缝；每个语言要真正有 Cmd+Click / 悬浮 / 引用，需要
① 装对应语言服务器、② `lsp-stdio.servers` 里配 `command` 与 `extensionToLanguage`、③ 重启。

**当前 profile 只配了 2 个**：`typescript-language-server`（`.ts .tsx .js .jsx .mjs .cjs`）、`pyright`（`.py`）。
其余 90 多个后缀全部只有语法高亮。下面是每个已支持格式对应的**候选服务器**（全量清单，均未配置）：

| 格式（后缀） | 语言服务器 | 备注 |
|---|---|---|
| `.ts .tsx .js .jsx .mjs .cjs` | `typescript-language-server` | ✅ 已配置 |
| `.py` | `pyright` | ✅ 已配置 |
| `.java` | Eclipse JDT LS `jdtls` | 需要 JDK |
| `.go` | `gopls` | |
| `.rs` | `rust-analyzer` | |
| `.c .h .cpp .hpp .cc .hxx .m .mm` | `clangd` | 建议有 `compile_commands.json` |
| `.cs` | `csharp-ls` / OmniSharp | |
| `.vb` | OmniSharp | |
| `.php` | `intelephense` | |
| `.rb` | `ruby-lsp` / `solargraph` | |
| `.kt` | `kotlin-language-server` | |
| `.swift` | `sourcekit-lsp` | 随 Xcode toolchain |
| `.lua` | `lua-language-server` | |
| `.yaml .yml` | `yaml-language-server` | 也做 schema 校验 |
| `.json .jsonc` | `vscode-json-languageserver` | |
| `.json5` | `vscode-json-languageserver`（近似） | JSON5 专用较少 |
| `.html .htm .css .scss .less` | `vscode-langservers-extracted`（html/css） | 一个包带 html/css/json |
| `.vue` | Volar（`vue-language-server`） | |
| `.svelte` | `svelte-language-server` | |
| `.astro` | `@astrojs/language-server` | |
| `.md .markdown .mdx` | `marksman` / `markdown-oxide` | |
| `.sh .bash .zsh .bashrc .zshrc .profile .bash_profile` | `bash-language-server` | |
| `.ps1` | PowerShell Editor Services | |
| `.sql` | `sql-language-server` / `sqls` | |
| `Dockerfile` / `*.dockerfile` | `dockerfile-language-server-nodejs` | |
| `.hcl .tf .tfvars` | `terraform-ls` | |
| `.graphql .gql` | `graphql-language-service-server` | |
| `.proto` | `buf lsp` / `protols` | |
| `.zig` | `zls` | |
| `.nim` | `nimlangserver` | |
| `.ex .exs` | `elixir-ls` | |
| `.dart` | Dart analysis server | 随 Dart SDK |
| `.scala` | Metals | |
| `.groovy .gradle` | `groovy-language-server` | 社区 |
| `.r` | R `languageserver` | |
| `.jl` | `LanguageServer.jl` | |
| `.hs` | `haskell-language-server` | |
| `.clj` | `clojure-lsp` | |
| `.erl` | `erlang_ls` | |
| `.ml` | `ocaml-lsp` | |
| `.fs` | `fsautocomplete` | |
| `.pl` | `Perl::LanguageServer` / `perlnavigator` | |
| `.glsl` | `glsl-language-server` | |
| `.wgsl` | `wgsl-analyzer` | |
| `.xml .svg .xsd .xsl .xslt .plist` | `lemminx` | XML 家族 |
| `.toml` | `taplo` | 官方 TOML LSP |
| `.mk` / `Makefile` | 社区 `makefile-language-server`（无主流） | |
| `.ini`、`.env`、`.diff`、`.patch`、`.bat`、`.cmd` 等其余点文件 | 无主流语言服务器 | |

这些服务器体积普遍很大（几十到几百 MB），**不建议随插件 dependencies 安装**；
仍由 `enable-lsp` 检测并按需提示用户安装，`servers` 配置以 profile 为准。
有些需要额外环境（`clangd` 要编译数据库、`jdtls` 要 JDK、`pyright` 要 pythonPath 等）。
迁移到 0.3 时 `@deepseek-ai/dsh-lsp*` 已从 0.2.2-rc.5 升到 0.3.0-rc.4（否则被兼容性检查禁用）。

**建议的接入优先级**（按常见度）：Go（gopls）→ Rust（rust-analyzer）→ Java（jdtls）→
C/C++（clangd）→ YAML（yaml-language-server）→ JSON（vscode-json-languageserver）→ Shell（bash-language-server）。

### E. 其余展示侧缺口（非 LSP，2026-12-27 审计）

> Monaco 渲染器已于 2026-12-27 移除（`src/client/monaco.js`、`monaco-editor` 依赖、host 静态路由、harness Monaco 检查均已删除），本节不再含 Monaco 项。

1. **大纲**：2026-12-27 已覆盖全部 54 个带 Lezer grammar 的已支持后缀（此前只覆盖 13 个示例文件）。
   - 代码声明：TS/JS（interface/type/enum/namespace/成员）、Python、Java、C/C++、Go、Rust、PHP、Elixir、WGSL、Zig、Nim（仅例程）；
   - 结构：Markdown 标题；JSON/JSON5/YAML 的 key；CSS/SCSS/Sass/Less 的 selector / at-rule；
     HTML/Svelte/Astro/Vue/XML 的 element（HTML `script` 内的 JS 声明照常出）；HCL/Terraform 的 block / attribute；
     Makefile 的 target / 变量；Batch 的 label / set 变量；SQL 的 CREATE/ALTER 对象（仅 DDL，用语句文本正则提取）。
   - **仍不能出大纲**：39 个 `StreamLanguage` 后缀 —— `sh bash zsh bashrc zshrc bash_profile profile rb lua swift toml ini env dockerfile cs kt jenkinsfile dart scala groovy gradle r jl hs clj erl ml fs vb pl ps1 proto diff patch glsl m mm graphql gql`。
     它们没有 Lezer 树 → 无大纲、无折叠、无符号面包屑；另有 `.gitignore`、`.editorconfig` 等没有 grammar 的纯文本后缀同样不能。
     这些只能靠 LSP 或另写解析器。
   - `.scss` / `.sass` 改用官方 `@codemirror/lang-sass`（新增 devDependency；之前 scss 套 css grammar，
     `//` 注释/嵌套会解析错，大纲也跟着错）。Sass 从 StreamLanguage 变为 Lezer → 两者都有大纲。
   - 样例补齐：`examples/web/outline.ts` / `outline.tsx`、`examples/p1b/Main.java`、`examples/p1c/sample.xml`、
     `examples/p1c/config.json`、`examples/p1/schema.sql`、`examples/p1c/build.bat`（labels）。
2. **文件名 / 后缀边界**：`Dockerfile.*` pattern 能接管，但 `body.jsx` 仍取“最后一段”后缀 →
   `Dockerfile.dev` 的 suffix 是 `dev`，没有高亮；`.env.local` 这类多段点文件不在 `EXTENSIONS` 中，不接管。
3. **自动化**：harness 只断言 suffix 列表（不验证 grammar 是否加载、高亮、大纲）。
   2026-12-27 新增 `test/outline.mjs`（109 项，`npm test` 会跑）：覆盖各 grammar family 的符号名、Markdown 层级、
   C++ 变量初始化 / TS 箭头参数误报、StreamLanguage 不抛错。仍没有逐后缀的大纲快照。
4. **体积 / 首屏**：`dist/client.js` 约 2.07MB，所有 grammar 一次性进 bundle，没有按语言懒加载。

## 3. 实施记录（P2 未做；展示侧另见 2.E）

| 阶段 | 内容 | 状态 |
|---|---|---|
| P0 | jsx/mjs/cjs/html/css/scss/less + lang-html/lang-css devDeps | ✅ |
| P1 | yaml、shell、sql → 后续：go/rust/cpp/php/vue/less、legacy ruby/lua/swift/toml/ini/dockerfile/cs/kt；scss/sass → lang-sass | ✅ |
| P1 补漏 | legacy-modes: dart/scala/groovy/r/julia/haskell/clojure/erlang/ocaml/fsharp/vb/perl/powershell/protobuf/diff/shader/objectiveC；社区包: zig/nim/elixir/hcl/terraform/wgsl/batch/json5/graphql；mdx/astro 近似 | ✅ |
| P3 | 点文件后缀 + `sidebarRightTabs` 无点文件名类型 + PlainFileView（复用 CodeView） | ✅ |
| 大纲补全 | 全部 Lezer grammar 后缀出大纲（声明 + 结构）；SCSS/Sass 换 lang-sass；StreamLanguage 除外 | ✅ |
| P2 | 语言服务器（gopls、rust-analyzer、clangd、jdtls、yaml-language-server、bash-language-server …） | ⏳ 未做 |

**bundle 体积轨迹**（`dist/client.js`）：886KB（P0）→ 941.8KB（P1 首批）→ 1.35MB（P1 全量）
→ 1.73MB（补漏）→ 2.08MB（+graphql-language-service）→ 2.07MB（移除 Monaco）。`EXTENSIONS`：50 → 98 → 100 项。

**验收**：`node scripts/build.mjs && node test/harness.mjs` 68/68；`node test/outline.mjs` 109/109；locale 8×71。
`test/harness.mjs` 的 suffix 断言随 `EXTENSIONS` 同步。

## 4. 风险与约束

| 风险 | 处理 |
|---|---|
| bundle 体积 | 已从 886KB 涨到 2.07MB（100 后缀 + 社区 grammar + graphql-language-service）；后续可考虑按需懒加载 |
| 大纲缺失符号 | 39 个 StreamLanguage 后缀没有 Lezer 树 → 无大纲/面包屑/折叠；Lezer 语言按 grammar 的节点名提取（结构格式见 2.E） |
| 语言服务器不可得 | 不内置、不进 `dependencies`，由 `enable-lsp` 检测并提示 |
| 社区包质量 | zig/nim/elixir/hcl/terraform/wgsl/batch/json5/graphql 是社区包（版本较老/单一维护者），升级 DSH 或 CodeMirror 时要回归 |
| 语法近似 | mdx→markdown、astro→html、svelte→html、json5→json5、scss/sass 各用其 grammar；在文档标注 |
| 测试 | 每加后缀更新 `test/harness.mjs` 的 suffix 断言与 `test/outline.mjs` 的期望符号 |

## 5. 结论

预览接管与语法高亮已完成：`EXTENSIONS` 100 项 + 无点文件名 pattern（Dockerfile/Makefile/Jenkinsfile/Procfile）
+ 点文件后缀，语法由官方 / legacy / 社区 grammar 提供。

**但“只剩 LSP”仍不准确**，除 LSP 外还有（详见 2.E）：
- 大纲已覆盖全部 54 个 Lezer grammar 后缀；**39 个 StreamLanguage 后缀**没有 Lezer 树 → 无大纲/面包屑/折叠；
- `Dockerfile.*` 后缀识别、`.env.local` 等边界；
- harness + outline 测试覆盖有限；bundle 2.07MB 一次性加载。

Monaco 渲染器已移除，本插件现在只用 CodeMirror 6。

LSP 目前只有 TS/JS（typescript-language-server）与 Python（pyright）有跳转/悬浮/引用；
其余语言需按 p02 的方案逐个接 language server，由 `enable-lsp` 检测、profile 提供。

下一步：修后缀边界等 2.E 余项 → StreamLanguage 语言若也要大纲需逐语言另想办法 → 按需接 P2（Go / Rust / Java）。
