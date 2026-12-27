# p01 · 视觉与文案设计

本插件 (`dsh-code-plugin`) 的三条跟随 DSH 主题的规则：**字号**、**配色**、**语言**。含现状盘点、问题、目标规范、组件映射与实施清单。

三条规则一致：**不写死**、**只引用 DSH 主题变量**、**跟随宿主设置**（字号、明暗/自定义主题、语言）。

> **2026-12-27**：Monaco 渲染器已移除，本插件只用 CodeMirror；以下涉及 Monaco 的段落仅保留为历史记录。

## 1. 字号

### 1.1 现状盘点

扫描 `src/client/**` 得到的字号声明（SVG 图标内部字号属于图形，不计入）：

| 位置 | 当前值（改造前） | 是否跟随 DSH 设置 |
|---|---|---|
| CodeMirror 主题 `codemirror.js` | `12.5px` | ❌ 写死 |
| Monaco `monaco.js` | `12.5` | ❌ 写死 |
| 文件树根 / 目录 / 文件名 `register.js` | `--dsh-content-font-size-secondary`（默认 13px） | ✅ |
| 文件树 git 字母 `.cv-files-git` | `11px` | ❌ |
| 文件树提示 `.cv-files-note` | `12px` | ❌ |
| 变更面板根 `.cv-changes` | `--dsh-content-font-size-secondary` | ✅ |
| 变更面板计数 / 状态字母 / 行号 / 增删统计 | `--dsh-content-font-size-secondary` | ✅ |
| 变更面板 diff 正文 | `--dsh-content-font-size-secondary` | ✅ |
| Toast `.cv-toast` | `--dsh-content-font-size`（默认 14px） | ✅ |
| 头部面包屑 `.cv-crumbs` | `12px` | ❌ |
| 面包屑分隔符 `.cv-sep` | `11px` | ❌ |
| 头部按钮 / 分段控件 `.cv-seg` | `12px` | ❌ |
| 下拉菜单 `.cv-menu` | `13px` | ❌ |
| 菜单项 `.cv-menu-item` | `13px` | ❌ |
| 悬浮提示 `.cv-tip` | `12px` / 代码块 `11.5px` | ❌ |
| 引用面板 `.cv-refs` | `12px` | ❌ |
| 空状态 `.cv-empty` | `12px` | ❌ |
| 大纲徽章 `.cv-outline-badge` | `11px` | ❌ |

### 1.2 问题

1. **一半写死**：页面主区（编辑器、头部、菜单、悬浮提示）不随 DSH 的「字号」设置变化，只有文件树/变更面板跟随，整体不一致；
2. **刻度混乱**：现存 `11 / 11.5 / 12 / 12.5 / 13 / 14` 六档，缺乏层级含义；
3. **编辑器反而最小**：编辑器 12.5px，比文件树 13px 还小，与"代码比正文小、但不应小于辅助信息"的直觉冲突；
4. **行高不联动**：字号跟随设置后，行高若写死会出现拥挤或松散；
5. **两套来源**：正文用 `--dsh-content-font-size*`，代码却与 DSH 的 `--dsh-code-font-size` 无关。

### 1.3 设计原则

1. **所有文字都跟随 DSH 设置**：只引用 DSH 主题变量，不出现硬编码像素（SVG 图形字号除外）；
2. **两个来源，各司其职**：
   - 正文/界面文字 → `--dsh-content-font-size`（默认 14px）与其派生 `--dsh-content-font-size-secondary`（默认 13px）；
   - 代码文字 → `--dsh-code-font-size`（默认 11px，可设 10–16），按 DSH Markdown 代码块的口径换算；
3. **刻度收敛到 4 档**，并给每档一个语义名；
4. **行高用倍数**（1.5 / 1.6），不写死像素；
5. **变量集中在插件根节点**，组件只消费语义变量，方便以后整体调档。

### 1.4 目标刻度

在 `.dsh-code-viewer` 与 `.cv-files`、`.cv-changes` 的作用域内定义一次：

```css
.dsh-code-viewer,
.cv-files,
.cv-changes {
  /* 主内容：编辑器之外的可读文本（Toast、空状态标题等） */
  --cv-font-content: var(--dsh-content-font-size, 14px);
  /* 控件与正文：头部按钮、菜单、文件树、变更面板、diff 正文 */
  --cv-font-control: var(--dsh-content-font-size-secondary, 13px);
  /* 辅助信息：状态字母、计数、行号、分隔符、提示 */
  --cv-font-meta: calc(var(--cv-font-control) - 1px);
  /* 代码：编辑器与内联代码，按 DSH 代码块口径（默认 12px，设置 10–16 时同步） */
  --cv-font-code: max(calc(12px + (var(--dsh-code-font-size, 11px) - 11px)),
                      calc(var(--dsh-content-font-size, 14px) - 2px));
}
```

| 档位 | 默认渲染值 | 用途 |
|---|---|---|
| `--cv-font-content` | 14px | 主内容（Toast、面板标题、空状态主文案） |
| `--cv-font-control` | 13px | 控件与正文（按钮、菜单、文件树、变更面板、diff） |
| `--cv-font-meta` | 12px | 辅助信息（git 字母、计数、行号、分隔符、提示文案） |
| `--cv-font-code` | 12px | 代码（CodeMirror / Monaco / 悬浮提示里的代码块）。取「代码字号换算值」与「正文字号 − 2px」的较大者：只调大正文时编辑器也会跟着变大，但永远不会低于该下限 |

选择 `--dsh-code-font-size` 而不是 `--dsh-content-font-size` 作为代码来源的理由：DSH 的「代码字号」是独立设置项，Markdown 代码块已经按 `calc(12px + delta)` 渲染；插件编辑器与之一致，用户在会话里看到的代码与预览里的代码大小才统一。

### 1.5 组件映射

| 组件 / 选择器 | 使用档位 | 备注 |
|---|---|---|
| `.cv-crumbs` 面包屑 | `--cv-font-meta` | 路径类信息不抢视觉 |
| `.cv-crumbs .cv-sep` 分隔符 | `--cv-font-meta` | 原 11px，统一上移一档 |
| `.cv-seg` 渲染器切换、按钮文字 | `--cv-font-control` | 原 12px → 13px |
| `.cv-outline-badge` 大纲徽章 | `--cv-font-meta` | |
| `.cv-menu` / `.cv-menu-item` | `--cv-font-control` | 原 13px，保持一致 |
| `.cv-tip` 悬浮提示 | `--cv-font-meta` | |
| `.cv-tip` 内代码块 | `--cv-font-code` | 原 11.5px |
| `.cv-refs` 引用面板 | `--cv-font-meta` | |
| `.cv-empty` 空状态 | `--cv-font-content` | 主文案，略带一级 |
| `.cv-toast` | `--cv-font-content` | 已是 14px，改用变量 |
| `.cv-files` 文件树根 | `--cv-font-control` | 已跟随，改语义名 |
| `.cv-files-git` | `--cv-font-meta` | 原 11px |
| `.cv-files-note` | `--cv-font-meta` | 原 12px |
| `.cv-changes` 变更面板根 | `--cv-font-control` | 已跟随 |
| `.cv-diff-*` diff 正文与行号 | 正文 `--cv-font-code`、行号 `--cv-font-meta` | diff 是代码，跟代码字号 |
| `.cv-changes-add/del` 统计 | `--cv-font-meta` | |
| CodeMirror 主题 `fontSize` | `--cv-font-code` | 支持 CSS 值 |
| Monaco `fontSize` | `--cv-font-code` 的数值 | 见下节 |

行高：正文与控件 `1.5`；代码与 diff `1.6`。

### 1.6 Monaco 的数值化

Monaco 的 `fontSize` 只接受数字，需要把 CSS 变量换算成数值：

```js
/** Read the plugin's code font size as a number for Monaco options. */
function codeFontSize() {
  const raw = getComputedStyle(document.body).getPropertyValue('--dsh-code-font-size').trim()
  const base = Number.parseFloat(raw)
  const size = Number.isFinite(base) ? base : 11
  return Math.max(10, Math.min(16, size)) + 1   // DSH 代码块口径：11 → 12
}
```

在挂载时读取一次，并在字号变化时 `editor.updateOptions({ fontSize })`。字号变化可以通过 `MutationObserver` 监听 `documentElement` 的 `style`/`data-*` 属性，或由宿主设置面板触发重渲染；先按"挂载时读取 + 设置变更后重建"实现，后续再考虑实时监听。

### 1.7 实施清单

- [ ] 在 `.dsh-code-viewer` / `.cv-files` / `.cv-changes` 定义四个 `--cv-font-*` 变量；
- [ ] `plugin.jsx` 头部、菜单、悬浮提示、引用面板、空状态改用语义变量；
- [ ] `files/register.js` 三处字号改用语义变量；
- [ ] `plugin.jsx` 变更面板与 diff 改用语义变量（diff 正文改 `--cv-font-code`）；
- [ ] `codemirror.js` 主题 `fontSize` 改 `var(--cv-font-code)`；
- [ ] `monaco.js` 增加 `codeFontSize()` 并在挂载时应用；
- [ ] 行高统一为倍数；
- [ ] 清理残留的 11 / 11.5 / 12.5 硬编码。

### 1.8 验收

1. DSH 设置里把「字号」调成 16、代码字号调成 14：刷新后头部、菜单、文件树、变更面板、Toast 全部变大；编辑器与 diff 跟代码字号变大；
2. 调回默认：各处恢复 14 / 13 / 12 / 12；
3. 代码字号调到 10：编辑器与 diff 不应小于 11px（下限保护）；
4. harness 全绿（59 项），并补一条"字号声明中不存在非 SVG 的硬编码 px"的静态检查。


## 2. 配色

### 2.1 现状盘点

`src/client/plugin.jsx` 与 `files/register.js` 里现存大量硬编码色值：

| 位置 | 现状 | 问题 |
|---|---|---|
| `.cv-menu` 菜单 | `#f3f3f3` / `#3b3b3b` / `#c8c8c8`，暗色另写 `#252526` / `#cccccc` / `#454545` | VS Code 色值，与 DSH 主题脱节 |
| `.cv-menu::-webkit-scrollbar-thumb` | `#c1c1c1` / `#424242` | 同上 |
| `.cv-menu-item:hover` / `.cv-menu-selected` | `#e4e6f1` / `#dfe4f3`，暗色 `#2a2d2e` / `#37373d` | 同上 |
| `.cv-menu-item:focus-visible` | `#0058bd` / `#007fd4` | 同上 |
| 菜单阴影 | `rgba(0,0,0,.24)` / `rgba(0,0,0,.5)` | 应走 elevation token |
| CodeMirror 选区 | `rgba(64,120,242,.4)` / `rgba(97,175,239,.45)` | 未用主题色 |
| git 语义色 | `#e2c08d` / `#81b88b` / `#c74e39` / `#73c991` 及浅色变体 | 语义合理，但应集中定义一次 |
| 其余（文件树、变更面板、Toast、按钮） | 已使用 `--dsw-alias-*` | 已符合规范 |

：明暗两套手写色值是主要问题——DSH 切换主题（含自定义主题）时菜单会与新主题不匹配。

### 2.2 配色规范

原则：**不出现字面色值**（git 语义色与 SVG 图标填充除外），全部消费 DSW 别名 token。

| 用途 | 变量 |
|---|---|
| 浮层背景（菜单、Tips、卡片） | `--dsw-alias-bg-layer-1` / `-2` / `-3` |
| 主文字 / 次文字 / 三级文字 | `--dsw-alias-label-primary` / `-secondary` / `-tertiary` |
| 边框 / 分隔线 | `--dsw-alias-border-l1` / `-l2` / `-l3` |
| Hover 背景 | `--dsw-alias-interactive-bg-hover` |
| 选中背景（当前项、选中行） | `--dsw-alias-interactive-bg-active` |
| 焦点描边 | `--dsw-alias-state-business-primary` |
| 主按钮 | `--dsw-alias-bg-layer-2` + `border-l2`（中性，不用饱和色） |
| 投影 | `--dsw-elevation-prominent` / `--dsw-elevation-float` |
| 圆角 | `--dsw-radius-sm` / `-md` / `-lg` |
| 滚动条 | 滑块 `--dsw-alias-border-l2`，轨道透明 |

**例外**：git 状态色（M/A/D/U）属于领域语义，保留固定色值，但集中声明在插件根节点（`.cv-files`、`.cv-changes` 已有），并提供明暗两套（现有 `body:not([data-ds-dark-theme])` 分支保留）。

代码选区颜色改为主题色混合，避免两套写死：

```css
.cm-selectionBackground { background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 32%, transparent) !important; }
```

### 2.3 三种主题模式如何适配

DSH 的设置是「浅色 / 深色 / 跟随系统」，但对插件只有一个可观察结果：

```html
<!-- 浅色（含系统为浅色的跟随模式） -->
<body>
<!-- 深色（含系统为深色的跟随模式，或用户显式选深色） -->
<body data-ds-dark-theme>
```

即**跟随系统由 DSH 自己解析**成一个具体主题，再通过 `data-ds-dark-theme` 属性落到 DOM 上。插件不需要读 `prefers-color-scheme`，也不该读——否则用户显式选「浅色」而系统是深色时会被系统设置覆盖。

适配分三层：

| 层 | 做法 |
|---|---|
| CSS（大头） | 只用 `--dsw-alias-*` token。这些 token 在 `body` 上按明/暗定义，属性一变自动换值，**无需任何 `body[...]` 分支** |
| 必须显式分支的地方 | git 语义色、少数图标色，用 `body[data-ds-dark-theme]` 选择器，而不是 `@media (prefers-color-scheme)` |
| JS 驱动的编辑器 | 监听 `body` 的 `data-ds-dark-theme` 属性变化，重配主题（见下） |

编辑器主题切换：

```js
// 观察宿主解析后的主题，而不是系统偏好
const observer = new MutationObserver(() => {
  const dark = document.body.hasAttribute('data-ds-dark-theme')
  view.dispatch({ effects: themeCompartment.reconfigure(dark ? darkTheme : lightTheme) })
  monaco.editor.setTheme(dark ? 'cv-dark' : 'cv-light')
})
observer.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
```

要点：

1. **只用属性监听**：`attributeFilter: ['data-ds-dark-theme']`，跟随系统切到深色时 DSH 会更新该属性，插件自然收到；
2. **CodeMirror 用 `Compartment` 重配**（已有 `Compartment` 依赖），不重建编辑器；
3. **Monaco 用 `setTheme`**，需要预先 `defineTheme` 明暗两套；
4. 监听器随组件卸载断开，避免泄漏；
5. 自定义主题（如果宿主允许）同样只改 token，插件不感知具体主题名。

清单补充：

- [ ] 删除菜单等处的 `body[data-ds-dark-theme]` 覆盖块（token 已足够）；
- [ ] 保留 git 语义色的明暗两套，但改为 token 声明；
- [ ] CodeMirror 增加主题 `Compartment` + `MutationObserver`；
- [ ] Monaco `defineTheme` 明暗两套 + `setTheme` 监听；
- [ ] 验收：三种模式来回切换（含系统外观切换）时界面与编辑器主题实时跟随，无需刷新。

### 2.4 实施清单

- [ ] 菜单相关 12 处硬编码色值替换为 alias token；
- [ ] 删除暗色专用覆盖块（token 已自带明暗）；
- [ ] 阴影换 elevation token；
- [ ] CodeMirror 选区改 `color-mix`；
- [ ] git 语义色集中定义并保留明暗两套；
- [ ] 语法高亮（CM / Monaco）继续用现有主题，但背景/边框对齐 token。


## 3. 语言

### 3.1 现状盘点

- 文案通过 `ctx.locale` 注册，命名空间 `ideViewer`，`plugin.jsx` 内维护 `en` / `zh` 两份字典；
- 组件通过 `props.t(key)` 取文案，回退显示 key；
- 仍有硬编码中文：宿主侧错误提示（`推送失败：…`、`未找到当前会话使用的模型…`）、`EXTENSIONS` 等常量、部分 `title`/`aria-label`。

### 3.2 语言规范

1. **界面文案 100% 走 `t()`**：按钮、菜单、提示、Toast、空状态、`title`、`aria-label`；
2. **两份字典必须同步**：新增 key 同时补 `zh` 与 `en`，缺一即视为缺陷；
3. **技术信息不翻译**：git 的原始 stderr、文件路径、代码片段保持原文；只本地化其前缀（如「推送失败：」→ `Push failed: `）；
4. **宿主侧文案**：宿主返回的 `message` 组装成英文/中文由客户端决定——宿主只回机器可读的 `code`，文案在客户端 `t()` 里查表（改造点见清单）；
5. **语言跟随 DSH 设置**：不提供插件级语言设置，完全跟随宿主 locale；
6. **数字、单位、文件名不本地化**；`+N −M` 等符号保持不变。

### 3.3 语言覆盖范围与回退

DSH 的语言能力分两层：

| 层 | 内容 |
|---|---|
| 核心内置 | `zh`、`en`（`LOCALE_IDS = ['zh', 'en']`） |
| 语言包 | 仓库里另有 `de` / `es` / `fr` / `ja` / `pt` / `ru` 字典，由语言包插件按需装配；`ctx.locale` 接受开放的语言标识 |

插件的策略：

1. **覆盖 DSH 提供的全部语言**：`zh`、`en`、`de`、`es`、`fr`、`ja`、`pt`、`ru` 各维护一份字典（当前 48 个 key，逐语言对齐）；
2. **未知语言一律回退英文**，绝不显示 key 或空白。回退链为：当前 locale → `en` → key（仅开发期可见）；
3. 新增 key 时**八份字典同时补齐**，缺任何一份视为缺陷（harness 做 key 集合比对）；
4. 以后 DSH 再增加语言，按同一结构补一份字典即可，`t()` 调用处零改动。

需要同步的约定：

- 注册时显式给出两份字典：`ctx.locale.register(NS, { en, zh })`；
- 组件拿到的 `t()` 必须保证回退发生在插件内（而不是依赖宿主对缺 key 的处理），实现上 `t = (key) => dict[key] ?? en[key] ?? key`；
- harness 增加两条检查：`zh`/`en` key 集合一致；把 locale 强制设为 `ja` 时返回的是英文而不是 key。

### 3.4 实施清单

- [x] 扫描 `src/client/**` 的中文硬编码，全部迁入字典（现仅字典内含中文）；
- [x] 宿主 `index.js` 的提交/推送/生成失败改为机器码：`staleClient` / `noSelection` / `pushFailed` / `llmUnavailable` / `modelMissing` / `genFailed` / `genTruncated` / `genEmpty` / `commitFailed`，客户端 `t()` 本地化并追加 `detail`；
- [x] 八份字典同步补齐（59 个 key）；
- [x] 构建期检查 `scripts/check-locales.mjs`：任何一份缺 key 或重复 key 直接让构建失败；
- [ ] 在非中英语言环境（如 `ja`）下跑一遍主流程，确认显示日语而不是 key 或英文。

## 4. 总验收

1. **字号**：改 DSH 字号/代码字号后，头部、菜单、树、面板、编辑器全部联动（详见第 8 节）；
2. **配色**：切换 DSH 明/暗主题及自定义主题，菜单、Tips、Toast、树、变更面板颜色全部跟随，界面无残留 VS Code 灰；
3. **语言**：切换 DSH 语言为中/英，界面文案全部切换，技术信息（文件路径、git 原始输出）保持原文；
4. harness 全绿（59 项）+ 新增静态检查（无字面色值 / 字典 key 对齐）。

## 5. 附录

### 5.1 与早期草稿的章节对应

| 早期编号 | 现行编号 |
|---|---|
| 1–8（第一部分） | 1.1–1.8（字号） |
| 9–11（第二部分） | 2.1–2.4（配色） |
| 12–15（第三部分） | 3.1–3.4、4（语言与总验收） |

### 5.2 变量速查

```css
/* 字号：在 .dsh-code-viewer / .cv-files / .cv-changes 作用域内定义一次 */
--cv-font-content:  var(--dsh-content-font-size, 14px);
--cv-font-control:  var(--dsh-content-font-size-secondary, 13px);
--cv-font-meta:     calc(var(--cv-font-control) - 1px);
--cv-font-code:     max(calc(12px + (var(--dsh-code-font-size, 11px) - 11px)),
                        calc(var(--dsh-content-font-size, 14px) - 2px));
```

```css
/* 配色：只允许这些 token（git 语义色与 SVG 图标除外） */
--dsw-alias-bg-layer-1 | -2 | -3
--dsw-alias-label-primary | -secondary | -tertiary
--dsw-alias-border-l1 | -l2 | -l3
--dsw-alias-interactive-bg-hover | -bg-active
--dsw-alias-state-business-primary
--dsw-elevation-prominent | -float
--dsw-radius-sm | -md | -lg
```
