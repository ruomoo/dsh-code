# 点文件样例（文件名的点就是后缀的分界）

`.env`、`.gitignore` 等**以点开头**的文件名，可以作为“扩展名”登记：
`documentFileName(".env")` → `.env`，`endsWith(".env")` ✓。

| 文件 | 后缀 | 说明 |
|---|---|---|
| `.env` | `env` | properties 语法（KEY=VALUE） |
| `.gitignore` | `gitignore` | 纯文本预览 |
| `.editorconfig` | `editorconfig` | 纯文本 |
| `.bashrc` / `.zshrc` / `.bash_profile` / `.profile` | `bashrc` `zshrc` `bash_profile` `profile` | shell 语法 |
| `.npmignore` / `.prettierignore` | `npmignore` `prettierignore` | 纯文本 |

在文件树里需要打开「显示隐藏文件」（眼睛）才能看到它们。

**注意**：`.env.local` 这类带后缀的点文件不会被 `env` 匹配（`endsWith(".env")` 不成立）。

无扩展名的 `Dockerfile`、`Makefile`、`Jenkinsfile`、`Procfile` 现在已支持（见 `examples/plain/`、`examples/p1c/`）。
