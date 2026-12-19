# P1 补漏格式样例

对应 p03 §1 表格里「补漏已接入」的部分：legacy-modes 流式语法 + 社区 Lezer grammar + 特殊文件名。

| 文件 | 后缀/名字 | grammar |
|---|---|---|
| `main.dart` | `.dart` | clike dart |
| `Main.scala` | `.scala` | clike scala |
| `script.groovy` / `build.gradle` | `.groovy` `.gradle` | groovy |
| `analysis.R` | `.r` | r |
| `main.jl` | `.jl` | julia |
| `Main.hs` | `.hs` | haskell |
| `core.clj` | `.clj` | clojure |
| `main.erl` | `.erl` | erlang |
| `main.ml` | `.ml` | oCaml |
| `Program.fs` | `.fs` | fSharp |
| `Module1.vb` | `.vb` | vb |
| `script.pl` | `.pl` | perl |
| `hello.ps1` | `.ps1` | powershell |
| `hello.proto` | `.proto` | protobuf |
| `sample.diff` / `sample.patch` | `.diff` `.patch` | diff |
| `shader.glsl` | `.glsl` | clike shader |
| `Hello.m` / `Hello.mm` | `.m` `.mm` | objectiveC / objectiveCpp |
| `main.zig` | `.zig` | codemirror-lang-zig |
| `main.nim` | `.nim` | codemirror-lang-nim |
| `hello.ex` / `script.exs` | `.ex` `.exs` | codemirror-lang-elixir |
| `main.hcl` / `main.tf` / `terraform.tfvars` | `.hcl` `.tf` `.tfvars` | hcl / terraform |
| `shader.wgsl` | `.wgsl` | @iizukak/codemirror-lang-wgsl |
| `build.bat` / `deploy.cmd` | `.bat` `.cmd` | @exercism/codemirror-lang-batch |
| `config.json5` | `.json5` | codemirror-json5 |
| `doc.mdx` | `.mdx` | markdown 近似 |
| `page.astro` | `.astro` | html 近似 |
| `schema.graphql` / `query.gql` | `.graphql` `.gql` | codemirror-graphql cm6-legacy |
| `Jenkinsfile` | `Jenkinsfile` | groovy（sidebarRightTabs pattern） |
| `Procfile` | `Procfile` | 纯文本（sidebarRightTabs pattern） |

点文件（`.bashrc` `.zshrc` `.bash_profile` `.profile` `.npmignore` `.prettierignore`）在 `examples/dotfiles/` 里。

## 已知限制

- 这些大多是 legacy stream parser：有高亮，没有 Lezer 树 → 没有大纲/面包屑符号；
- `mdx` / `astro` 是 markdown / html 近似；
- 没有接 LSP（Cmd+Click/悬浮仍只有 TS/JS + Python）。
