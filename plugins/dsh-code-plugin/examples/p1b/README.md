# P1 第二档验证样例

补完 P1 的语法：官方 `@codemirror/lang-*` 包 + `legacy-modes` 的 stream parser。

| 文件 | 后缀 | grammar |
|---|---|---|
| `main.go` | `.go` | `@codemirror/lang-go` |
| `main.rs` | `.rs` | `@codemirror/lang-rust` |
| `hello.c` / `hello.cpp` | `.c` `.h` `.cpp` `.hpp` `.cc` `.hxx` | `@codemirror/lang-cpp` |
| `index.php` | `.php` | `@codemirror/lang-php` |
| `App.vue` | `.vue` | `@codemirror/lang-vue` |
| `App.svelte` | `.svelte` | html 近似（无官方 svelte grammar） |
| `less` 已升级 | `.less` | `@codemirror/lang-less`（不再借 CSS） |
| `theme.sass` | `.sass` | legacy-modes sass |
| `script.rb` | `.rb` | legacy-modes ruby |
| `init.lua` | `.lua` | legacy-modes lua |
| `main.swift` | `.swift` | legacy-modes swift |
| `Cargo.toml` | `.toml` | legacy-modes toml |
| `settings.ini` | `.ini` | legacy-modes properties |
| `app.dockerfile` | `.dockerfile` | legacy-modes dockerFile |
| `Program.cs` | `.cs` | legacy-modes clike csharp |
| `Main.kt` | `.kt` | legacy-modes clike kotlin |

Monaco 侧一一对应（go / rust / cpp / php / vue / html / scss / ruby / lua / swift / toml / ini / dockerfile / csharp / kotlin）。

## 已知限制

- 无扩展名的 `Dockerfile`、`Makefile`、`.gitignore`、`.env` 仍无法按后缀登记（p03 §2.C）；
- legacy stream parser 没有 Lezer 树 → 这些语言没有大纲/面包屑；
- 语法高亮不代表有 LSP 语义（p03 §2.D 未接）。
