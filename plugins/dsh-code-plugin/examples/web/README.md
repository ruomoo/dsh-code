# P0 格式验证样例

对应 p03 §2.A（零依赖、只差登记）新支持的 8 个后缀。都是最小示例，只用于看高亮/折叠，不依赖任何运行时。

| 文件 | 后缀 | 看什么 |
|---|---|---|
| `app.jsx` | `.jsx` | JSX 标签 / 属性 / `{expression}` 高亮 |
| `helper.mjs` | `.mjs` | ESM 语法（import/export、模板字符串） |
| `legacy.cjs` | `.cjs` | CommonJS（`require`、`module.exports`） |
| `index.html` | `.html` | 标签、属性、注释、`<!doctype>` |
| `fragment.htm` | `.htm` | 无 `<html>` 的片段也能正确高亮 |
| `style.css` | `.css` | 选择器、变量、媒体查询 |
| `theme.scss` | `.scss` | 嵌套 / `$变量` / `&` 父选择器（近似 CSS 语法） |
| `print.less` | `.less` | `@变量` 与嵌套（近似 CSS 语法） |

## 怎么测

用仓库当工作区，在文件树里打开 `plugins/dsh-code-plugin/examples/web/<文件>`：

- 默认 CodeMirror：应有语法高亮、括号匹配、代码折叠；
- 切 Monaco：语言应对应（jsx/mjs/cjs → javascript；html/htm → html；css/scss/less → css/scss/less）；
- `.jsx` / `.mjs` / `.cjs` 的 Cmd+Click、悬浮、引用走 TS language server（与 `.ts` 同 provider）；
- `.html` / `.css` 等目前只有语法高亮，**没有 LSP 语义**（p03 图例里 `—` 的含义）。

## 已知限制

- `.scss` / `.less` 借用 `@codemirror/lang-css` 的 CSS 语法，能高亮但不会严格解析 SCSS/LESS 专有语法（嵌套、`$`/`@` 变量）；
- 无扩展名的 `Dockerfile`/`Makefile` 还没支持（见 p03 §2.C）。
