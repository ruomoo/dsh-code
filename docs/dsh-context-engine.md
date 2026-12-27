# dsh-context-engine 技术方案

- 状态：草案 v0.1（2026-12-23），待评审
- 适用宿主：DeepSeek Harness **0.3.0-rc.4**，Desktop profile
- 定位：专门面向 DSH **token 用量优化**的 Host-only 插件
- 说明：本文只是技术方案，尚未实现、未安装

## 0. 命名

| 对象 | 命名 |
|---|---|
| npm 包 / 插件名 | `dsh-context-engine` |
| Cordis 行 id | `context-engine` |
| 展示标题 | Context Engine / 上下文引擎 |
| 未来代码目录 | `plugins/dsh-context-engine/` |
| 本文档 | `docs/dsh-context-engine.md` |

缩写约定：下文 **M1–M5** 指本插件的五个模块；**W / O / B** 分别指模型上下文窗口、单次输出预留、压缩 headroom。

## 1. 一句话结论

`dsh-context-engine` 以**不改模型、不发额外请求、不改变任务语义**为前提，把此前“最值得先做的优化”收敛成一套可配置、可测量、可回滚的上下文治理机制：

1. **更早压缩**：用官方 `compaction-basic` 的低阈值配置替换默认的 72 万 token 触发线；
2. **控制大块工具输出**：在结果进入上下文前做无损 JSON 转码，原文落盘可回查；
3. **降低每步固定成本**：测量 system / tools / messages 的占比，按 agent 显式限制不用的工具；
4. **推理档位**：展示实际 reasoning effort 与费用影响，只给建议，不自动切换；
5. **会话习惯**：显示上下文预算水位与压缩提醒，不自动新建会话。

MVP 建议先做 **M1 观测 + M2 转码**，同时把 **M3 压缩配置**作为插件自带的推荐 preset；M4、M5 的 UI 化放后。这样收益最大的一步可以立刻落地，风险最大的自动改动都不做。

## 2. 已核实的事实

以下数字来自当前运行的 DSH 0.3.0-rc.4（Desktop profile）与本会话日志。

### 2.1 token 花在哪

一次真实会话快照（25 次模型调用）：

| 项目 | 数值 |
|---|---:|
| 合计 token（含缓存读） | 1,552,481 |
| 未命中缓存的输入 | 127,417（约 8%） |
| **缓存命中的输入** | **1,412,480（约 91%）** |
| 输出（含 reasoning） | 12,584（约 1%） |
| 上下文 | 首步约 16.5k → 快照末约 97.5k token |

结论：Agent 每一步都把 system prompt、工具定义和几乎全部历史重新发一遍。**缓存读便宜，但总量仍随步数增长**；长会话的 token 近似按步数平方增长。

首步 prompt 的构成快照：

- 工具定义：38 个工具，schema 的 JSON 约 **40,463 字符**（约 1 万 token）；
- system message：约 **23,585 字符**（约 6 千 token）；
- 首步 usage：约 **16,531 token**。

所以“减少每步固定成本”里，工具定义是最大的结构性开销；但工具能力本身是任务成功率的一部分，只能**由用户显式选择**隐藏，不能自动删。

### 2.2 默认压缩触发太晚

当前路由：`deepseek-account / deepseek-flash`，W = 1,048,576，O = 256,000。

`@deepseek-ai/dsh-compaction-basic` 的触发公式是：

```text
thresholdTokens = floor(min(W × thresholdRatio, W − O − headroomTokens))
```

默认 `thresholdRatio = 0.8`、`headroomTokens = 65,536`，于是：

```text
min(1,048,576 × 0.8, 1,048,576 − 256,000 − 65,536) = 727,040 tokens
```

默认保留量 `retainRatio = 0.16`，约为 `0.16 × (W − O) ≈ 126,800 tokens`。也就是说，**72 万 token 之前默认不会自动压缩**；这是为了防溢出，不是为了省 token。

### 2.3 推理与工具输出

- profile 的 `agent-default-model` 已配置 `reasoningEffort: low`，但该会话前 4 步的 request header 实际记录的是 `high`，之后才变回 `low`；这类“默认值和实际请求不一致”的情况需要被观测到。
- 该会话快照里 reasoning 文本约 3.6 万字符；输出合计只有约 1.26 万 token，**降推理是容易做的一步，但不是主要开销**。
- 大工具输出是主要放大源：`plugin_manager` 的 `list_bundles` 一次约 49,658 字符，`cordis_inspect` 完整输出一次约 49,929 字符；它们在后续每一步都会被重发。
- 一次离线回放里，JSON 可解析的工具结果共约 17.2 万字符，重编码后约 12.3 万字符（约 −28.9%）；若按全部工具输出字符（约 69.3 万）算，约 −6.9%。这是**字符数**，不等于账单 token，但收益方向可以确认。

### 2.4 可用的宿主扩展点

| 扩展点 | 用途 | 已核实 |
|---|---|---|
| `tools/post-execute` | waterfall，返回 `{ kind: 'accept', content }` 可替换工具结果的模型可见文本 | 有 `PostToolDecision` 类型 |
| `ctx.spillStore.saveText({owner, source, suggestedName, content})` | 按 session 保存完整原文，返回 `locator / bytes / retrievalHint` | 存在；本地后端写私有目录 |
| `@deepseek-ai/dsh-compaction-basic` | 自动压缩，Config 含阈值、保留量、摘要模型、`modelPolicies` | 已挂载，tokenMeter 与 compaction 服务存在 |
| `ctx.tokenMeter` | `measure()`、`contextPressure()`、`estimateMessage()` | 已挂载 |
| 会话投影 `tokenUsage` / `contextPressure` / `contextBreakdown` | 四类 token 计数、上下文压力、system/tools/message 估算 | 在 `dsh-token-meter` 文档中 |
| `ctx.tools.restrict({allow | deny})` | 对某个 agent 隐藏工具，移除其完整 schema 成本 | 文档明确支持 per-agent；由 context effect 释放 |
| `agent.model.select(...)` | 切换某 agent 下一次请求的 `provider/model/reasoningEffort` | `dsh-agent` 文档明确有 |
| `ctx.agentDefaultModel.saveSelection(...)` | 改新建 agent 的默认选择 | 适合“新会话默认 low”而不是中途改 |
| `ctx.configEditor` | 保存 profile config 变更并走 Loader 重载 | 服务存在 |

### 2.5 一个和 UI 有关的事实

当前 DSH 0.3.0-rc.4 的设置页只有 Account / General / Models / Agent presets 四块；`compaction-basic`、`tool-result-pruner` 没有自己的配置页。插件配置界面并不是由 Config schema 自动生成的：**插件要提供 UI，必须自己注册 `plugins.bundle.config` / `plugins.row.config` / `settings.section`**。

因此本方案的用户界面也属于插件工作，不能假设宿主会白给。

## 3. 目标与非目标

### 目标

- 在相同任务成功率下，降低总 token / 计费成本；目标先定为**可比任务上 15% 以上**（以 provider usage 为准，不承诺所有负载都达到）。
- 所有内容转换**可逆**，不把“摘要/删改”伪装成无损。
- 不增加额外 LLM 请求；不引入网络调用；不新增模型可见的工具定义或系统提示词（除非用户显式开启）。
- 让用户能回答三个问题：钱花在哪、插件省了多少、哪些动作需要我确认。
- 默认保守，效果可回滚，配置改动走 profile patch。

### 非目标

- 不做通用 LLM 代理/路由器，不改 provider、模型或定价；
- 不替换 DSH 核心，也不在 v1 自建压缩引擎；
- 不自动新建会话、不自动切换模型或推理档位、不自动关插件；
- 不做有损删除：任何被缩短的原文都必须有 `restore` 指针；
- 不把字符数当作精确 token 数；不把缓存命中价当未命中价。

## 4. 总体设计

### 4.1 五个模块与对应关系

| 此前提出的优化 | 模块 | 实现方式 | 默认 |
|---|---|---|---|
| 1. 把自动压缩阈值调低（收益最大） | **M3 · Compaction policy** | bundle patch 覆盖官方 `compaction-basic` 的 `thresholdRatio` / `retainRatio` | 开（preset） |
| 2. 控制大块工具输出 | **M2 · Result transcoder** | `tools/post-execute` 重编码 + `spillStore` 原文 | 开 |
| 3. 减少每步固定成本 | **M1 + M4 · Ledger / Tool budget** | 读取 `contextBreakdown` 定位大头；`tools.restrict` 按 agent 隐藏用户选中的工具 | 观测开；限制默认关 |
| 4. 推理强度 | **M5 · Advice** | 展示实际 `reasoningEffort` 与默认值差异；一键只改“新会话默认” | 只读 |
| 5. 会话习惯 | **M5 · Budget guard** | 水位提示、压缩/新会话建议；不自动执行 | 只读 |

### 4.2 结构图

```text
工具调用结果
  │
  ▼
tools/post-execute (waterfall，先 next() 保留其它插件决定)
  │
  ├─ M2 encodeJsonText ──► 原文写入 ctx.spillStore
  │                         └─ 结果内嵌 restore 路径
  ▼
session 日志 / tokenUsage / contextPressure / contextBreakdown
  │
  ├─ M1 Ledger ──► Host 快照 ──► Client UI（v0.2）
  ├─ M3 读取当前 compaction 配置与推导出的阈值
  ├─ M4 agent/created ──► agent.ctx.tools.restrict(deny)
  └─ M5 水位与 reasoning 提醒（只展示，不自动执行）
```

### 4.3 职责边界

- 所有替换都在 `tools/post-execute` 内完成，不修改 `result.value`；失败时保持原结果，绝不把一次工具失败和一次优化失败混在一起。
- 所有改写结果先写 `spillStore`，再替换 content；写盘失败就不替换。
- `session` 是唯一事实源：统计从现有投影与事件推导；**不新增未知 session event type**（否则旧版/回放可能打不开）。
- 本插件不做任何 LLM 调用、不发网络请求、不读凭据。

## 5. 模块详细设计

### 5.1 M3 · 自动压缩阈值（收益最大）

**建议 preset**

在插件 bundle 的 `cordis.patch.yml` 用 id 覆盖官方行（需要确认加载顺序：插件 bundle 在官方 bundle 之后）：

```yaml
- id: compaction-basic
  name: "@deepseek-ai/dsh-compaction-basic"
  config:
    thresholdRatio: 0.1
    retainRatio: 0.03
```

对当前路由推导：

```text
threshold = floor(min(1,048,576 × 0.1, 727,040)) = 104,857 tokens
retain    ≈ 0.03 × (1,048,576 − 256,000) ≈ 23,777 tokens
```

也就是大约从 10.5 万上下文开始压缩，保留最近约 2.4 万原文。如果上下文以 20 万为目标，这个阈值能明显缩短“每一步都要发 30–70 万 token”的窗口。

**必须一起改 `retainRatio`**：默认保留约 12.7 万，大于新阈值 10.5 万，`compaction-basic` 会因“retention 必须小于 threshold”在加载时拒绝配置。建议不要设得比上述更激进：压缩本身会发一次摘要请求，阈值太小会导致频繁摘要、丢细节和额外的摘要成本。

**更细粒度的模型策略**

- 官方 Config 已支持 `modelPolicies: [{ provider, model, thresholdRatio, retainTokens, maxTokens, ... }]`，不需要自建引擎；
- 100 万窗口的 `0.1` 只有 10.5 万；换到 12.8 万窗口的模型就过小，必须按模型覆盖。基于 `tokenMeter` / 路由 `contextWindow` 自动推导更好；
- 第一阶段不实现 `CompactionEngine` 子类，避免和用户可能安装的其它压缩插件争抢 `compaction` 服务；如果将来要支持“绝对 token 预算”（如固定 8 万），再考虑只替换官方 backend 的子类实现。

**UI**

- 只读显示当前配置、W / O / B、由此得出的 threshold / retain；
- 用户切换 preset 时通过 `configEditor` 写入 profile patch（而不是自己找 YAML 文件），并在保存后确认生效；
- 如果检测到不是官方 `compaction-basic` 作为压缩后端，只告警，不自动改配置。

**为什么这是第一个要做**

它不需要写任何模型调用或新 hook，只改一个已有官方插件配置就能把长会话的每步重复成本大幅降低；插件化后只是把“推荐值 + 计算器 + 安全校验”做稳定。

### 5.2 M2 · 控制大块工具输出

#### A. 无损 JSON 转码（默认开）

只在工具调用成功且结果有文本块时触发；顺序是先 `await next()` 再改写自己的内容，做 waterfall 最后一道。

处理步骤：

1. 文本必须是完整 JSON（`JSON.parse` 成功）且位于 `[minChars, maxChars]`；
2. 去掉 JSON 空白；把“键集合相同的对象数组”转为列式：
   ```json
   {"$table":{"cols":["id","name"],"rows":[[1,"a"],[2,"b"]]}}
   ```
3. 在 `[{...}, {...}]` 的 `$table` 版本比普通数组版本更短时才采用，否则只做 minify；
4. 计算最终字符节省，必须达到 `minSavingRatio`（默认 12%）；
5. 调 `spillStore.saveText({ owner: { sessionId: exec.agent.id }, source: { kind: 'tool', toolName: exec.name, callId: exec.callId, label: 'original' }, suggestedName, content: 原文 })`；
6. 用新的文本替换 content：
   ```json
   {"$transcoder":{"restore":"<spill locator>","fmt":"$table={cols,rows}"},"value":<encoded>}
   ```
   完整原文可以用普通 `read` / `grep` 取回。

默认值（与之前原型一致，草案可调）：

| 字段 | 默认 | 说明 |
|---|---:|---|
| `enabled` | true | 总开关 |
| `minChars` | 800 | 太小的 JSON 转码收益不够，跳过 |
| `maxChars` | 1,000,000 | 避免超大同步解析 |
| `minSavingRatio` | 0.12 | 最终结果（含 wrapper）至少比原文短 12% 才替换 |
| `tableMinRows` | 2 | 均匀对象数组至少两行才尝试 `$table` |
| `includeTools` | `[]` | 非空时只处理这些工具 |
| `excludeTools` | `[]` | 永不处理的工具；可用来排除依赖格式的 specialized tool |

改写的健壮性要求：

- 只处理 `decision.kind === 'accept'` 且 `result.isError === false`；
- `decision.value` 已被别的插件替换时直接跳过（不能同时设置 content 和 value）；
- `exec.agent === undefined`（非 agent 调用）跳过；
- 发生任何异常（JSON、存储、信号取消）都返回原 decision，**不能让工具结果变成失败**；
- `exec.signal.aborted` 后不替换；
- 每个文本块独立判定；非文本块、图片、file、其它工具内容原样保留。

可逆性：

- `$table` 是表示法转换，一个 `decodeTables` 就能还原成等价 JSON；
- 原始字节（包含缩进、顺序、尾换行）由 `spillStore` 原样保存，可用 `restore` 路径核对；
- 插件自身不保存全文到日志/console，报错只带工具名与错误消息。

实测（离线回放当前会话快照）：

- 17.2 万 JSON 字符 → 约 12.3 万（−28.9%，不含最后的 wrapper）；
- 一个 40 行对象数组的 pretty JSON 6,993 字符 → 2,806 字符（已在临时原型中验证，含 `restore` 链接与 `$table`）；
- 原文文件与输入用 `cmp` 比对完全一致；不需要模型调用。

#### B. 大文本“预览 + 溢出”（可选，默认关）

对无法解析为 JSON 的超长文本（日志、`bash` 输出等）可以：

- 超过 `maxResultChars` 时保留开头 `headChars`、结尾 `tailChars`，中间替换为明确标记与 `spill` 路径；
- 默认不开启，因为模型看到的是有损预览；必须只在能接受“需要时再 read 原文”的负载下启用；
- 默认排除 `read` / `grep` / `glob` / `lsp` 等可能承载精确代码语义的工具。

它属于“控制输出”的一环，不是无损转码；应单独用开关和配置文件表达。

#### C. 重复结果去重（后续）

同一 session 内，同工具/同文本的 SHA-256 在短 TTL（如 90 秒）内重复出现时，替换为“与前面第 N 步相同，引用 seq/路径”。需要考虑缓存命中与错误恢复，放后。

### 5.3 M1 + M4 · 减少每步固定成本

#### M1 · Context Ledger

只读模块，优先复用 `tokenMeter` 的投影，不重扫会话：

- `tokenUsage`：`uncachedInputTokens`、`outputTokens`、`cacheReadTokens`、`cacheWriteTokens`；
- `contextPressure`：`pressureTokens`、`projectedTokens`、`contextWindow`；
- `contextBreakdown`：`systemTokens`、`toolsTokens`、`messageTokens`。

展示：

- 首步/当前上下文大小；相对上次增长的来源（tool 输出、新的 assistant 输出、system/tools 变化）；
- 工具 schema 的近似成本排行（按 `JSON.stringify(toolDefinition)` 长度 / 4 估算，明确标注是近似值）；
- 当前 `tokenUsage` 的四桶和缓存命中率；
- 当前 `reasoningEffort` 与默认值差异（M5）。

不做的事：不改 prompt，不截断日志，不把“缓存读”当成“免费”。

#### M4 · Tool budget（显式、按 agent）

功能：

- 列出现有可见工具（`ctx.tools.getAll(agent)`）及其 schema 字符成本；
- 用户可以为某个会话勾选一组“不用的工具”，插件调用该 agent 作用域的 `tools.restrict({ deny: [...] })`；
- 在 `agent/created` 回调里注册，用 `agent.ctx.effect()` 管生命周期，同时保留自己的 disposer，保证 agent disposal 或插件 unload 都能释放；
- 限制改变只影响之后的步骤（DSH 在每步开始捕获 `ToolStep`）；会话 resume 时从配置重建；
- 展示预计每步少多少 token（`toolsTokens` 减少量），实际值用下一步 usage 验证。

注意：

- tool `guidance` 会随隐藏消失，但独立注册的 system prompt section（例如 bash 的说明、skill 目录）不会，所以不要把“隐藏工具”说成“完全消除该能力的所有文本”；
- 不自动隐藏：隐藏 `apply_patch`、`bash` 之类的关键工具会降低成功率；
- 更轻的 `agent preset`（如简单问答用 minimal/chat）作为提示，而不是默认切换。

#### 可选：schema 瘦身/延迟加载

DSH 的 `ToolSchema` 有 `deferLoading?: true`，但文档也说明 provider enforcement 有限。MVP 不依赖它；在 M4 的观测数据证明某个工具长期不用后，再评估是否给可延迟工具加标记。给其它插件已有的工具改 schema 属于更激进的侵入式方案，单独讨论。

### 5.4 M5 · 推理强度与会话习惯

#### 推理强度

- Ledger 从 request header / 会话事件读取实际 `reasoningEffort`，不要只读配置里的默认值（本会话就出现过默认 `low`、前 4 步实际 `high`）。
- 展示 reasoning 输出占比与“最近 N 步的输出 token”；建议简单任务使用最低档。
- 提供“把新会话默认改为 low”的一键操作：调用 `agentDefaultModel.saveSelection({ ...currentSelection(), reasoningEffort: 'low' })`，只影响之后新建的 agent。
- **不在会话中途自动改档**：`agent.model.select(...)` 会改下一次请求的 model selection，可能带来 model-switch 提示和前缀缓存失效；如果用户显式点“本会话降档”，作为可选按钮并说明风险。
- 量化上，推理不是主项：当前快照 1.26 万输出 token vs 155 万总量；所以它是“低垂果实”，不是“银弹”。

#### 会话习惯

- 会话内显示“上下文预算水位”：`contextPressure.projectedTokens / 推荐阈值`，在 60% / 80% 时提示；
- 提示里给两个动作：`/compact` 或新建会话；不自动执行；
- 不自动生成摘要（那会再花一次模型请求）；如果将来做 handoff，算可选成本，明确标价；
- 在 README/帮助里保留简短习惯建议：一任务一会话、大任务后 `/compact`、大文件用 read offset/grep、少整段 dump、调研用普通 subagent 并只回摘要。

这一块基本是“展示 + 建议”，因此也不会触发新的 token 消耗。

## 6. 配置与对外接口

### 6.1 插件 Config（Host）

```yaml
- insert:
    - id: context-engine
      name: "dsh-context-engine"
      config:
        transcode:
          enabled: true
          minChars: 800
          maxChars: 1000000
          minSavingRatio: 0.12
          tableMinRows: 2
          includeTools: []
          excludeTools: []
        preview:
          enabled: false
          maxResultChars: 24000
          headChars: 8000
          tailChars: 2000
        toolBudget:
          enabled: false
          deny: []
        warnings:
          warnRatio: 0.6
          dangerRatio: 0.8
```

`compaction-basic` 的阈值不在这个 Config 里，它是官方 compaction 自己的配置；dsh-context-engine 通过 bundle patch/配置页面负责推荐与展示，避免维护两份真相。

### 6.2 Host 对 Client 的只读快照（v0.2）

建议使用一个小的 Remote / 会话投影，返回：

```text
{
  contextWindow,
  pressureTokens,
  thresholdTokens,
  retainTokens,
  usage: { uncachedInput, cacheRead, cacheWrite, output },
  breakdown: { system, tools, messages },
  transcode: { calls, charsIn, charsOut, spillCount },
  reasoningEffort,
  defaultReasoningEffort,
  warnings: [...]
}
```

原则：只读快照从 Host 的现有投影聚合，不把全文或具体工具输出发到 Client；UI 只消费聚合数字。若要保存“累计节省”，单独注册一个小的 `sessionProjections` unit 或插件自己的小型存储；**不新增未知 session 事件类型**。

### 6.3 UI（v0.2）

- **插件详情页**（`plugins.bundle.config`）：开关、阈值、工具预算的编辑；Host 提供配置读写和校验；
- **会话区域**：只读水位/成本条（可参考上下文占用 UI 的显示位置），给 `/compact` / 新会话的复制提示；
- 主题只使用 `--dsw-alias-*`，不硬编码颜色；
- 没有 UI 时，MVP 仍可通过 `cordis.patch.yml` 配置；不会像上一轮发现的那样“界面里找不到入口就误以为没配置”。

## 7. 安全、回滚与兼容

- 所有替换原始文本必须经 `spillStore`，保存失败 → 不替换；
- 不联网、不读凭据、不调用 LLM；
- 失败只降级（原结果不变），不把工具结果变成错误；
- 所有模块可单独开关；卸载插件后 `tools.restrict` 的 effect 随 agent.ctx 释放；
- 多个会改写 `tools/post-execute` 的插件共存时：先 `next()` 取下游结果、只在 accept 且未用 `value` 替换时改写；不要和接管 `compaction` 的第三方引擎混用；
- `engines.dsh` 固定到 `^0.3.0-rc.4` 起步；升级 DSH 后跑回放与集成测试；
- 不写 `session` 新事件；不修改 profile YAML 文件——改配置用 `configEditor`；
- `spillStore` 的清理周期由宿主配置决定，默认按它的策略；不把原文写到公开目录。

## 8. 验证与指标

### 8.1 正确性

- **codec 单测**：`decodeTables(encode(text))` 与原文 JSON 数据深度相等；倾斜数组、空对象、非对象数组、无效 JSON、阈值边界；
- **集成**：安装后调用一个返回大 JSON 的 bash；确认收到 `$transcoder` 包裹；`restore` 文件用 `cmp` / SHA-256 与原文一致；非 JSON 文本原样；`enabled: false` 后原样；卸载后原样；
- **无副作用**：不改变 `result.value`；不改变图片/file 块；异常/取消路径保持原 decision；
- **工具预算**：restrict 后的下一步 `toolsTokens` 下降；卸载/agent 销毁后恢复。

### 8.2 效果

- 短期：字符节省、JSON 结果中的 `$table` 命中数、spill 文件命中/读取次数；
- 中期：相同任务的 `tokenUsage` 四桶、`contextPressure`、压缩次数、上下文增长曲线；
- 最终：按 provider usage 计费口径比较**每成功完成任务的总成本**，同时看成功率；不要只看 total tokens 中占比 91% 的 cache read；
- A/B 建议：同一组任务、同一模型、同一 preset，对照是否开启各模块；先离线回放再真实会话；
- 回滚条件：成功率下降、restore 被频繁读取导致净节省为负、tool budget 造成报错 → 自动/手动关闭对应模块。

## 9. 实施顺序（与“最值得先做”一致）

| 阶段 | 内容 | 风险 | 备注 |
|---|---|---|---|
| M0 决策 | 先把默认压缩阈值提上日程 | 低 | `thresholdRatio 0.1 / retainRatio 0.03` 可手工先验证 |
| M1 观测 | Ledger：复用 tokenMeter / 投影，先看到 breakdown | 很低 | 不改变任何请求 |
| M2 转码 | `tools/post-execute` 无损 JSON + spill；单测/集成 | 中低 | 默认只处理 JSON、省 ≥12% 才替换 |
| M3 策略 | 把压缩 preset 与计算器进插件；配置编辑器 | 中 | 只在官方 `compaction-basic` 上做 config 覆盖 |
| M4 固定成本 | Tool budget 只读报告 → 显式 `tools.restrict` | 中 | 默认不隐藏工具 |
| M5 习惯/UI | 水位提醒、reasoning 建议、插件详情页 | 中 | 只建议，不自动切换 |
| 后续 | 重复输出去重、超大文本预览、延迟加载、绝对 token 预算 | 高 | 另行评审与基准 |

**如果只做一件事**：先做 M3 的阈值 preset（不是写新引擎）；**如果只写一个功能**：做 M2 的无损 JSON 转码 + 原文可回查。

## 10. 待确认问题

1. 默认阈值采用 `0.1 / 0.03` 还是更保守的 `0.15 / 0.05`？是否需要按 provider/model 分层？
2. 插件自带 compaction preset 是否默认开启？还是只显示推荐、由用户在详情页点“应用”？
3. M2 是否只在 `tool result` 文本 block 上做；是否允许“大文本预览”作为 opt-in 的有损模式？
4. Tool budget 的默认隐藏候选：需要先统计真实使用率，不能用臆测决定。
5. v0.1 是否要带 Client UI，还是先 Host-only + patch 配置、UI 放 v0.2？
6. 发布形态：`private: true` 本地目录，还是发布到 npm / dsh-market（发布前检查包名与 engines）？

---

## 附：与已有社区插件的关系

社区里已有 `dsh-plugin-save-token`、`dsh-readprune`、`billion-context`、`dsh-compaction-weave`、`@magic6/dsh-compaction-policy-engine` 等解决局部问题。本插件的差异点是**把“压缩策略 + 无损 JSON 转码 + 固定成本观测 + 会话建议”做成一个统一的可测量闭环**，而不是再做一个只有压缩开关的包装。若正式实现，应避免与其它接管 `compaction` 服务的插件同时启用，并在 README 里明确。
