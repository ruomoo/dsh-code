# P1 第一档验证样例

新增的三类语法包（都进 devDependencies、打进 `dist/client.js`）。

| 文件 | 后缀 | grammar | 看什么 |
|---|---|---|---|
| `settings.yaml` | `.yaml` | `@codemirror/lang-yaml` | 嵌套、列表、锚点/别名高亮 |
| `settings.yml` | `.yml` | 同上 | `.yml` 用同一 grammar |
| `deploy.sh` | `.sh` | `legacy-modes` → shell | 变量、函数、条件 |
| `completion.zsh` | `.zsh` | 同上（`.bash` 同样映射） | 同一套 shell 语法 |
| `query.sql` | `.sql` | `@codemirror/lang-sql` | 关键字、字符串、注释、别名 |

## 怎么测

在工作区里打开 `plugins/dsh-code-plugin/examples/p1/<文件>`：

- CodeMirror：语法高亮 + 折叠（YAML 的折叠依赖语法包）；
- Monaco：语言分别为 yaml / shell / sql；
- 语义（Cmd+Click/悬浮）目前**没有**接对应语言服务器（p03 §2.D）。

## 已知限制

- `sh/bash/zsh` 用 `@codemirror/legacy-modes` 的 shell stream parser（没有 Lezer 树，大纲/面包屑不提供）；
- `lang-sql` 只做语法高亮，默认方言为标准 SQL。
