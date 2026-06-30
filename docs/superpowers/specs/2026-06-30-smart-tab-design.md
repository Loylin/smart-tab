# Smart-Tab 设计文档

- **日期**: 2026-06-30
- **状态**: 设计已确认，待最终 spec review
- **项目类型**: 全新项目（greenfield）

## 1. 概述

Smart-Tab 是一个 Windows 桌面应用。用户在任意位置双击 `TAB` 键，屏幕中央弹出一个 Spotlight 风格的输入框；用户输入指令或文本后，应用先在本地 RAG 知识库中检索相关资料，将资料与用户输入拼装成增强 prompt，交给本地运行的 opencode agent 平台执行，并把结果以流式方式实时显示在弹窗内，支持持续对话。

### 核心目标

- 全局热键（双击 TAB）唤起屏幕中央 Spotlight 风弹窗
- 弹窗内持续对话（Spotlight 风格：输入 -> 流式回答 -> 可追问）
- 后端**可插拔**，当前主打调用**本地 opencode CLI/Server**
- **本地向量库 + 本地嵌入**的 RAG 知识库
- skill/指令体系**复用 opencode**

### 技术栈

- **桌面框架**: Tauri（Rust 后端 + Web 前端）
- **本地嵌入**: `fastembed`（ONNX Runtime，模型 `BGESmallENV15`，384 维）
- **本地向量库**: `lancedb`（嵌入式，进程内，无独立 server）
- **Agent 后端**: 本地 `opencode serve` HTTP Server + SSE 流式（Rust `reqwest` 直连）

参考开源实现：shodhRAG、vaultmind（均为 Tauri + 本地 RAG 的完整实现）。

## 2. 总体架构与模块边界

```
+-----------------------------------------------------------+
|  Tauri 应用 (单进程)                                       |
|                                                           |
|  +-----------------+         +----------------------+     |
|  | 前端 (WebView)   |<------->|  Rust 后端 (core)     |     |
|  | - Spotlight 弹窗 |  IPC/   |                      |     |
|  | - 对话流 UI      |  Event  |  +-----------------+ |     |
|  | - 设置/知识库管理 |         |  | hotkey 模块      | |     |
|  +-----------------+         |  | (双击TAB检测)    | |     |
|                              |  +-----------------+ |     |
|                              |  +-----------------+ |     |
|                              |  | rag 模块         | |     |
|                              |  | fastembed+lancedb| |     |
|                              |  +-----------------+ |     |
|                              |  +-----------------+ |     |
|                              |  | agent 模块       | |     |
|                              |  | (可插拔 trait)   | |     |
|                              |  +--------+--------+ |     |
|                              +-----------+----------+     |
+------------------------------------------+----------------+
                                           | HTTP + SSE
                                           v
                                 +----------------------+
                                 | opencode serve        |
                                 | (子进程, 127.0.0.1)   |
                                 +----------------------+
```

### 五个核心模块

| 模块 | 职责 | 依赖 | 对外接口 |
|---|---|---|---|
| `hotkey` | 监听双击 TAB，发"显示弹窗"事件 | Windows 键盘钩子 | `on_double_tab(callback)` |
| `window` | 弹窗显隐、居中、焦点、失焦隐藏 | Tauri window API | `show()` / `hide()` |
| `rag` | 文档导入、分块、嵌入、检索 | fastembed, lancedb | `index(docs)` / `retrieve(query, k)` |
| `agent` | 可插拔后端 trait，当前实现 opencode | reqwest, SSE | `AgentBackend` trait |
| `orchestrator` | 串联：检索 -> 拼 prompt -> 调 agent -> 回传流 | 上面四个 | Tauri command `ask(input)` |

**关键设计点**：`agent` 模块是一个 Rust `trait AgentBackend`，opencode 只是第一个实现。未来加直连 API（OpenAI/GLM）只需新增一个 impl，其余模块零改动——这就是"可插拔"。

## 3. 双击 TAB 检测 + 弹窗行为

### 双击 TAB 检测

```
全局键盘钩子 (WH_KEYBOARD_LL)
  | 捕获每次 TAB 按下
判断：距上次 TAB 按下 < 300ms ?
  +- 是 -> 触发"显示弹窗"，并吞掉这次 TAB（不传给前台应用）
  +- 否 -> 记录时间戳，正常放行 TAB（不影响正常 Tab 切换/缩进）
```

| 问题 | 设计 |
|---|---|
| 检测方式 | Windows 低级键盘钩子 `SetWindowsHookEx(WH_KEYBOARD_LL)`，全局生效 |
| 双击窗口 | 默认 **300ms**（设置可调），两次 TAB 间隔小于此值算双击 |
| 第一次 TAB | **正常放行**——否则破坏所有应用的 Tab 键。只在确认双击后，第二次 TAB 才吞掉 |
| 误触发 | 300ms 阈值 + 仅纯 TAB（无 Ctrl/Alt/Shift 修饰键）才计数，降低误触 |
| Rust crate | 原生 `windows` crate 调钩子（需"吞键"能力，`rdev` 吞键支持弱） |

**已知副作用（用户已接受）**：双击 TAB 时第一次 TAB 必须放行，因此在文本编辑器/IDE 里双击 TAB 会先插入一个 Tab 缩进再弹窗。这是该热键方案的先天限制，用户选择保留双击 TAB 并接受此副作用。

### 弹窗行为

| 行为 | 设计 |
|---|---|
| 位置 | 屏幕中央偏上（约屏高 1/3 处，符合 Spotlight 习惯） |
| 样式 | 无边框、圆角、半透明背景、阴影；始终置顶 |
| 出现 | 立即获取键盘焦点，光标落在输入框 |
| 消失 | (1) 失焦自动隐藏 (2) `Esc` 隐藏 (3) 提交后保持打开（持续对话） |
| 隐藏不等于退出 | 隐藏时进程常驻后台（保持 opencode serve 连接与会话），下次双击秒开 |
| 多显示器 | 弹在当前鼠标/焦点所在显示器的中央 |

### 后台常驻策略（用户已确认）

托盘常驻 + opencode 常驻：应用启动后常驻系统托盘，双击 TAB 秒开；`opencode serve` 随应用常驻并保持会话。

## 4. RAG 知识库模块

栈：`fastembed`（本地 ONNX 嵌入）+ `lancedb`（嵌入式向量库）。

### 索引流（导入文档时）

- 用户在"知识库管理"界面添加文档/文件夹
- 解析提取纯文本（MVP: .md/.txt 直读）
- 分块 chunking（约 512 token 滑动窗口，重叠约 64 token，保留来源元数据）
- fastembed 批量嵌入，得到 384 维向量（BGESmallENV15）
- 写入 lancedb 表：{ id, vector, text, source_path, chunk_index }
- 建 ANN 索引（IVF-PQ, cosine 距离）

### 检索流（每次提问时，实时）

- 用户 query 经 fastembed 嵌入为 query 向量
- lancedb 向量检索 top-k（默认 k=5），cosine 相似度
- （可选）相似度阈值过滤，太低的丢弃
- 返回 `Vec<RetrievedChunk>` { text, source_path, score }

### 模块接口

```rust
pub struct RetrievedChunk {
    pub text: String,
    pub source_path: String,
    pub score: f32,
}

pub trait KnowledgeBase {
    async fn index_documents(&self, paths: Vec<PathBuf>) -> Result<IndexStats>;
    async fn retrieve(&self, query: &str, k: usize) -> Result<Vec<RetrievedChunk>>;
    async fn list_sources(&self) -> Result<Vec<SourceInfo>>;
    async fn remove_source(&self, path: &str) -> Result<()>;
}
```

### 关键决策（用户已确认）

| 问题 | 设计 |
|---|---|
| 嵌入模型 | `BGESmallENV15`（384维，约30MB）。可配置项，中文重度用户可换 `bge-small-zh` 系列 |
| 分块大小 | 512 token / 重叠 64（可设置） |
| 检索数量 k | 5（可设置） |
| 存储位置 | `%APPDATA%/smart-tab/kb/`（lancedb 目录 + 模型缓存），本地离线 |
| 多知识库 | MVP 单一全局知识库（多库列为后续迭代） |
| 文件格式 | MVP 仅 `.txt` `.md`（PDF/Word 列为后续迭代） |
| 模型分发 | 首次运行自动下载并缓存（需联网一次），之后离线 |

## 5. Agent 后端模块（可插拔 + opencode 集成）

### 可插拔抽象

```rust
/// 一次对话的增量输出
pub enum AgentEvent {
    TextDelta(String),     // 流式文本片段
    ToolCall(String),      // agent 调用了某工具（可显示给用户）
    Done,                  // 本轮回答结束
    Error(String),
}

#[async_trait]
pub trait AgentBackend: Send + Sync {
    async fn create_session(&self) -> Result<SessionId>;
    async fn send(&self, session: &SessionId, prompt: String)
        -> Result<impl Stream<Item = AgentEvent>>;
    async fn abort(&self, session: &SessionId) -> Result<()>;
}
```

未来加 `OpenAiBackend` / `GlmBackend` 只需实现这个 trait，orchestrator 完全不用改。

### opencode 实现（OpencodeBackend）

基于 opencode 官方接口（来源：dev.opencode.ai/docs/server/）：

- 应用启动：托盘服务 spawn 子进程 `opencode serve --port 4097 --hostname 127.0.0.1`（特意用 4097 而非 opencode 默认的 4096，避免与用户已运行的 opencode 实例端口冲突；带 `OPENCODE_SERVER_PASSWORD` 做本地 Basic Auth）
- 轮询 `GET /global/health` 直到 healthy
- 用户首次提问：`create_session()` -> `POST /session` -> { session_id }
- `send(session, prompt)` 流程：
  1. 先订阅 SSE：`GET /event`
  2. `POST /session/:id/prompt_async`，body `{ parts:[{type:"text", text: prompt}], agent:"build" }`
  3. 从 SSE 过滤本 session 的 `part.delta` -> `AgentEvent::TextDelta`
  4. 收到 message 完成事件 -> `AgentEvent::Done`
- 后续提问复用同一 session_id（持续对话）
- 应用退出：`POST /session/:id/abort` -> kill 子进程

### 关键决策（用户已确认）

| 问题 | 设计 |
|---|---|
| 进程管理 | 应用托管 opencode serve 子进程（随应用启停）。检测端口占用，必要时换端口 |
| 通信 | Rust `reqwest`（HTTP）+ SSE 客户端（`reqwest-eventsource` 或手写）。不引入 Node SDK，纯 Rust |
| 认证 | 本地 `OPENCODE_SERVER_PASSWORD` 随机生成，Basic Auth，仅本机回环 |
| agent 选择 | 默认 `build`。设置里可选 `plan` 等。复用 opencode 已有 agent/skill |
| 流式 | SSE 的 `part.delta` 实时推到前端，弹窗逐字显示 |
| 会话生命周期 | 弹窗隐藏不等于结束会话；显式"新对话"按钮或超时才开新 session |
| opencode 依赖 | 依赖外部 opencode（不内置打包）。启动时检测，缺失则在设置里引导安装/指定路径 |
| 模型/key 配置 | 复用 opencode 现有配置（模型、API key 都在 opencode 里配好），应用不另管 |

## 6. 编排器、数据流、错误处理与测试

### Orchestrator（唯一对前端暴露的命令入口）

```rust
#[tauri::command]
async fn ask(input: String, state: AppState) -> Result<()> {
    // 1. RAG 检索
    let chunks = state.kb.retrieve(&input, 5).await?;
    // 2. 拼装增强 prompt
    let prompt = build_prompt(&input, &chunks);
    // 3. 调 agent，流式回传
    let session = state.current_session().await?;
    let mut stream = state.agent.send(&session, prompt).await?;
    while let Some(event) = stream.next().await {
        // 4. 通过 Tauri Event 推到前端弹窗逐字渲染
        emit_to_frontend(&event);
    }
    Ok(())
}
```

**Prompt 拼装策略（方案 A 的核心）**：在用户问题前注入检索到的资料块，每块标注来源路径，末尾跟用户原始问题。
- 无检索结果：不注入资料块，直接发原始输入（退化为纯对话）
- 上下文超长：按 score 降序截断到 token 预算内

### 完整端到端数据流

双击 TAB -> hotkey 模块 -> 显示弹窗(window) -> 用户输入+回车 -> `orchestrator.ask()` -> `rag.retrieve()`（fastembed 嵌入 + lancedb 检索）-> `build_prompt()` -> `agent.send()`（opencode serve via HTTP/SSE）-> 流式 AgentEvent -> Tauri emit -> 弹窗逐字渲染 -> 用户可继续追问（同 session）或 Esc 隐藏。

### 错误处理

| 错误场景 | 处理 |
|---|---|
| opencode 未安装/serve 起不来 | 弹窗显示提示 + 设置里引导，不崩溃 |
| opencode serve 中途挂掉 | 健康检查发现 -> 自动重启子进程 -> 重建 session |
| RAG 检索失败/库为空 | 降级为纯对话（不注入资料），不阻断 |
| 嵌入模型未下载/下载失败 | 提示并允许重试；RAG 暂不可用但对话仍可用 |
| 网络/模型 API 错误（opencode 侧） | SSE error 事件 -> 弹窗显示错误文本 |
| 所有错误 | 结构化 `AppError` 枚举，前端友好展示 |

### 测试策略

| 层 | 测试 |
|---|---|
| `rag` | 单元测试：分块边界、嵌入维度、检索 top-k 正确性（用小型固定语料） |
| `agent` | 用 mock HTTP server 模拟 opencode 的 /session、/event SSE，测试 trait 实现 |
| `hotkey` | 双击窗口逻辑单元测试（时间戳判定），手动测试全局钩子 |
| `orchestrator` | 集成测试：mock agent + 真实 rag，验证 prompt 拼装与流式转发 |
| 端到端 | 手动冒烟：装好 opencode -> 双击 TAB -> 提问 -> 看流式输出 |

## 7. MVP 范围边界

**MVP 包含**：双击 TAB 弹窗、Spotlight 持续对话、opencode 集成（HTTP+SSE）、单一知识库（txt/md）的本地 RAG、托盘常驻、基础设置（热键阈值/k 值/agent 选择/模型路径）。

**MVP 不含（后续迭代）**：多知识库、PDF/Word 解析、结果回填焦点应用、自定义指令模板层、MCP 工具式检索、自定义后端（直连 API）、内置打包 opencode。

## 8. 关键技术依据（research 结论）

### opencode 集成（来源：dev.opencode.ai/docs/server、/sdk、/cli）

- `opencode serve --port <p> --hostname 127.0.0.1` 启动 headless HTTP server，默认端口 4096。
- 关键端点：`POST /session`（建会话）、`POST /session/:id/message`（阻塞发 prompt）、`POST /session/:id/prompt_async`（异步，204）、`GET /event`（SSE 事件流，含 `part.delta` 文本增量）、`GET /global/health`（健康检查）、`GET /agent`（列出 agent）。
- 认证：`OPENCODE_SERVER_PASSWORD` 环境变量启用 HTTP Basic Auth。
- agent 选择：prompt body 的 `agent` 字段，或 CLI `--agent` flag。
- 架构结论：用 HTTP server 模式（非一次性 spawn CLI），Rust 用 `reqwest` 直连，保持 server 常驻避免冷启动。

### 本地 RAG（来源：fastembed-rs、lancedb 官方 + shodhRAG/vaultmind 参考实现）

- 嵌入：`fastembed = "5"`（ONNX Runtime via `ort`，同步 API 无需 Tokio，Windows 可选 DirectML 加速），默认模型 `BGESmallENV15`（384 维，约 30MB，首次自动下载缓存）。
- 向量库：`lancedb = "0.30"`（嵌入式进程内，本地目录持久化，IVF-PQ ANN，cosine 距离，异步基于 Tokio——与 Tauri 天然契合）。
- 参考项目：shodhRAG（Tauri 2.0 + LanceDB + ONNX，最完整）、vaultmind、gleean（FastEmbed + LanceDB 最简洁集成）。
