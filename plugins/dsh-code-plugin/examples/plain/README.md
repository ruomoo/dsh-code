# 无扩展名文件样例

这些文件走的是我们新增的 `sidebarRightTabs` 扩展类型（`*/Dockerfile`、`Dockerfile.*`、`Makefile`、`GNUmakefile`、`*.mk`），
因为 `documentPreviews` 只能按 `.<ext>` 后缀匹配，认不出它们。

| 文件 | 匹配 | 语法 |
|---|---|---|
| `Dockerfile` | `Dockerfile` | legacy dockerfile |
| `Makefile` | `Makefile` | `codemirror-lang-makefile` |
| `build.mk` | `*.mk` | `codemirror-lang-makefile`（最小样例） |
| `syntax.mk` | `*.mk` | `codemirror-lang-makefile`（完整语法样例） |

## 怎么测

在文件树里点开 `plugins/dsh-code-plugin/examples/plain/Dockerfile`：

- 应该由**我们的查看器**接管（顶部显示一行路径，下面是带行号/折叠的 CodeMirror）；
- 不再是宿主内置的纯文本预览；
- tab 标题显示文件名 `Dockerfile`。

## 限制

- 只覆盖这几个文件名/后缀：`Dockerfile`、`Dockerfile.*`、`Makefile`、`makefile`、`GNUmakefile`、`*.mk`；
- 没有 LSP 语义（与其它未接 LSP 的格式一样）；
- makefile grammar 用的是社区包 `codemirror-lang-makefile@0.1.1`；Monaco 没有 makefile 语言 id，切换到 Monaco 时仍是纯文本。
- `syntax.mk` 覆盖：变量赋值（`:=`/`?=`/`+=`）、`define`、`include`/`-include`、`vpath`、条件语句、函数调用（`wildcard`/`patsubst`/`strip`/`call`/`warning`）、模式规则、order-only 依赖、自动变量（`$@`/`$<`/`$^`/`$(@D)`）、target-specific 变量、`::` 规则、`-`/`+` recipe 前缀。
