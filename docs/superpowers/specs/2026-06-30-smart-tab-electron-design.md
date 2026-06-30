# Smart-Tab Electron 设计文档

- **日期**: 2026-06-30
- **状态**: Electron + TypeScript 技术栈修订版
- **替代旧版**: `docs/superpowers/specs/2026-06-30-smart-tab-design.md`（旧版为 Tauri/Rust 方案）
- **项目类型**: 全新项目（greenfield）

## 1. 决策变更摘要

用户主要熟悉 Web + TypeScript + Node 技术栈，不熟 Rust。原 Tauri/Rust 方案虽然适合低级键盘钩子，但会让长期维护成本变高，并且需要手写 opencode HTTP/SSE 集成。

新方案改为 **Electron + TypeScript + 可配置全局热键**，默认热键为 **Ctrl+Tab**。这样可以：

- 使用 Electron `globalShortcut` 干净注册并吞掉组合键，无需低级键盘钩子。
- 使用官方 `@opencode-ai/sdk`，不手写 opencode HTTP/SSE 协议。
- 使用 Node 生态完成本地 RAG：`@huggingface/transformers` 本地 WASM 嵌入 + `@lancedb/lancedb` 本地嵌入式向量库。
- 避免安装 Rust 工具链，降低开发和维护门槛。

注意：`fastembed` npm 包仓库已归档，不用于新方案。

## 2. 核心目标

Smart-Tab 是一个 Windows 桌面应用。用户按下全局热键（默认 `Ctrl+Tab`，可配置）后，屏幕中央弹出 Spotlight 风格输入框。用户输入指令或文本后，应用先在本地 RAG 知识库中检索相关资料，将资料与用户输入拼装成增强 prompt，交给本地运行的 opencode agent 平台执行，并把结果以流式方式实时显示在弹窗内，支持持续对话。

MVP 目标：

- Electron 托盘常驻应用。
- 默认 `Ctrl+Tab` 全局热键唤起 Spotlight 弹窗，热键可配置。
- 弹窗内持续对话，支持流式输出。
- 复用外部已安装的 `opencode`，应用托管 `opencode serve` 子进程。
- 复用 opencode 现有模型、API key、agent 和 skill 配置。
- 本地 RAG：单一全局知识库，MVP 支持 `.txt` / `.md`。
- 本地嵌入与本地向量库，默认首次下载模型后可离线检索。

## 3. 技术栈

| 层 | 选择 | 原因 |
|---|---|---|
| 桌面框架 | Electron + TypeScript | 用户熟悉 Web/TS/Node，Windows 桌面能力成熟 |
| 构建 | Vite + electron-builder | TS 开发体验好，Windows 打包成熟 |
| UI | Vue 3（`<script setup>` + Composition API） | 用户指定；MVP 弹窗和设置页用 Vue 3 单文件组件 |
| 全局热键 | Electron `globalShortcut` | 标准组合键可干净吞键；默认 Ctrl+Tab，可配置 |
| Agent SDK | `@opencode-ai/sdk` | 官方 TS SDK，支持 session/prompt/event subscribe |
| 本地嵌入 | `@huggingface/transformers` | 当前官方 transformers.js 包，WASM/ONNX，本地运行，维护活跃 |
| 向量库 | `@lancedb/lancedb` | 官方 Node SDK，本地嵌入式目录，无 server，Windows 预编译二进制 |
| 配置存储 | JSON 文件 | `%APPDATA%/smart-tab/config.json`，简单可读 |
| 数据存储 | LanceDB 本地目录 + 模型缓存 | `%APPDATA%/smart-tab/kb/` 和 `%APPDATA%/smart-tab/models/` |

## 4. 总体架构

```
Electron App
├─ Main Process (Node/TS)
│  ├─ HotkeyService: globalShortcut 注册 Ctrl+Tab / 可配置热键
│  ├─ WindowService: 创建、显示、隐藏、居中 Spotlight BrowserWindow
│  ├─ OpencodeService: spawn opencode serve + @opencode-ai/sdk client + event stream
│  ├─ RagService: 文档导入、分块、嵌入、LanceDB 检索
│  ├─ ConversationService: 检索 -> 拼 prompt -> 调 opencode -> IPC 流式转发
│  └─ ConfigService: 读写 config.json
│
├─ Renderer Process (Web UI)
│  ├─ Spotlight 输入框
│  ├─ 对话流展示
│  └─ 设置页（热键、k 值、知识库路径、agent）
│
└─ External Child Process
   └─ opencode serve --port 4097 --hostname 127.0.0.1
```

核心边界：

- Renderer 只负责 UI，不直接访问文件系统、不直接调用 opencode。
- Main process 承担所有本地能力：热键、托盘、窗口、子进程、RAG、opencode SDK。
- RAG 层独立于 opencode，采用 prompt 注入式连接。未来换成直连 API 后端时，RAG 仍可复用。

## 5. 热键与窗口行为

默认热键：`Ctrl+Tab`。

选择原因：

- Electron `globalShortcut.register('Control+Tab')` 可直接注册并吞掉该组合键。
- 无需低级键盘钩子、无需 native addon、无需 Rust/C++。
- 默认可能与浏览器/IDE 的标签切换冲突，所以必须提供设置项允许用户改为其他组合键。

推荐允许的替代热键：

- `Ctrl+Shift+Space`
- `Alt+Space`
- `Alt+``
- `Ctrl+Alt+Space`

窗口行为：

| 行为 | 设计 |
|---|---|
| 位置 | 当前显示器中央偏上，约屏高 1/3 |
| 样式 | 无边框、透明背景、圆角、阴影、Spotlight 风格 |
| 显示 | 热键触发后 show + focus 输入框 |
| 隐藏 | Esc、失焦、托盘菜单 |
| 提交后 | 保持打开，用于持续对话 |
| 常驻 | 关闭窗口只隐藏，应用留在托盘 |

## 6. RAG 设计

使用 **prompt 注入式 RAG**：应用侧先检索，再把资料块拼进 prompt，交给 opencode。

### 索引流

1. 用户添加 `.txt` / `.md` 文件或文件夹。
2. Main process 递归扫描支持文件。
3. 读取文本。
4. 按约 512 token / 64 overlap 分块（MVP 可按词或字符近似）。
5. 使用 `@huggingface/transformers` 的 feature-extraction pipeline 生成向量。
6. 写入 LanceDB 表：`id`, `text`, `sourcePath`, `chunkIndex`, `vector`。

### 检索流

1. 用户输入 query。
2. 同一 embedding pipeline 生成 query vector。
3. LanceDB `vectorSearch(queryVector).limit(k).toArray()`。
4. 返回 top-k chunks。
5. ConversationService 将 chunks 注入 prompt。

默认模型：`Xenova/all-MiniLM-L6-v2`。

原因：体积适中、384 维、transformers.js 支持成熟、首次下载后可缓存离线。中文效果不是最强，但适合 MVP。后续可配置为多语模型。

## 7. opencode 集成

应用依赖外部已安装的 `opencode`，不内置打包。

启动流程：

1. Main process 检查 `opencode` 是否在 PATH。
2. 启动子进程：`opencode serve --port 4097 --hostname 127.0.0.1`。
3. 使用随机 `OPENCODE_SERVER_PASSWORD` 启用本地 Basic Auth。
4. 健康检查 `/global/health`。
5. 用 `@opencode-ai/sdk` 的 `createOpencodeClient({ baseUrl })` 连接。

会话流程：

1. 首次提问创建 opencode session。
2. 先订阅 `client.event.subscribe()`。
3. 发送 prompt 到 session。
4. 监听事件流，抽取文本增量并通过 IPC 推给 Renderer。
5. `session.idle` 或等价完成事件后结束本轮。
6. 后续提问复用同一 session，直到用户点击“新对话”。

模型、API key、agent、skill：

- 默认复用 opencode 现有配置。
- 默认 agent 为 `build`。
- 设置页允许选择 agent 名称（如 `build`, `plan`），但不管理模型 API key。

## 8. Electron 打包与原生模块

`@lancedb/lancedb` 包含 NAPI-RS `.node` 原生模块，并提供 Windows 预编译二进制。Electron 打包需要注意：

- 使用 `@electron/rebuild` 重建 native modules。
- 使用 electron-builder 或 Electron Forge。
- 配置 `asarUnpack` 包含 `**/*.node` 和 LanceDB native 文件。
- `@huggingface/transformers` 主要使用 WASM，不需要 electron-rebuild，但需要确保模型和 WASM 资源可下载/缓存，或后续做离线预置。

MVP 开发阶段先支持 dev 模式和本机打包，离线安装包预置模型列为后续。

## 9. 错误处理

| 场景 | 处理 |
|---|---|
| opencode 未安装 | 弹窗/设置页提示安装或指定路径 |
| opencode serve 启动失败 | 显示错误，允许重试 |
| opencode 子进程崩溃 | 自动重启，当前 session 失效并提示用户 |
| 模型首次下载失败 | RAG 暂不可用，降级为纯 opencode 对话 |
| 知识库为空 | 不注入上下文，直接提问 |
| LanceDB/native module 加载失败 | 设置页显示诊断信息，提示重新安装/重建 |
| 热键注册失败 | 提示该热键被占用，要求换热键 |

## 10. MVP 范围

包含：

- Electron app + tray。
- 默认 `Ctrl+Tab` 可配置全局热键。
- Spotlight 弹窗持续对话。
- `opencode serve` 子进程托管。
- `@opencode-ai/sdk` 会话与流式事件。
- 本地 `.txt` / `.md` 单知识库 RAG。
- Transformers.js 本地 embedding。
- LanceDB 本地向量检索。
- 基础设置页：热键、k 值、agent、知识库路径。

不包含：

- 双击 TAB。
- Rust/Tauri。
- PDF/Word 解析。
- 多知识库。
- 结果回填当前焦点应用。
- MCP 工具式检索。
- 自定义指令模板层。
- 内置打包 opencode。
- 离线安装包预置模型。

## 11. 技术依据

已核实的包：

- `@opencode-ai/sdk` v1.14.20，官方 TS SDK，纯 TS。
- `@lancedb/lancedb` v0.30.0，官方 Node SDK，本地嵌入式，Windows 预编译二进制。
- `@huggingface/transformers` v4.2.0，官方 transformers.js，WASM/ONNX，本地 embedding。

已排除：

- `fastembed` npm 包：仓库已归档，不用于新项目。

