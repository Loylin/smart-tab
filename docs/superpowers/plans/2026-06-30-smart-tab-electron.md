# Smart-Tab Electron Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build an Electron + TypeScript Windows app where a configurable global hotkey (default Ctrl+Tab) opens a Spotlight popup, retrieves local RAG context, sends an augmented prompt to local opencode via `@opencode-ai/sdk`, and streams the response back into the popup.

**Architecture:** Electron main process owns privileged/local capabilities: global shortcuts, tray, BrowserWindow lifecycle, opencode child process, RAG indexing/search, and IPC. Renderer is a sandboxed web UI. RAG uses `@huggingface/transformers` for local embeddings and `@lancedb/lancedb` as an embedded vector store.

**Tech Stack:** Electron, TypeScript, Vite, Vue 3, `@opencode-ai/sdk`, `@huggingface/transformers`, `@lancedb/lancedb`, electron-builder, Vitest.

**Spec:** `docs/superpowers/specs/2026-06-30-smart-tab-electron-design.md`

---

## File Structure

- `package.json` — scripts, deps, electron-builder config
- `tsconfig.json`, `vite.config.ts` — TypeScript/Vite config
- `electron/main.ts` — app bootstrap, tray, window, services, IPC registration
- `electron/preload.ts` — safe IPC bridge exposed to renderer
- `electron/services/config.ts` — load/save `%APPDATA%/smart-tab/config.json`
- `electron/services/hotkey.ts` — `globalShortcut` register/unregister, default `Control+Tab`
- `electron/services/window.ts` — Spotlight BrowserWindow creation/show/hide/center
- `electron/services/opencode.ts` — spawn `opencode serve`, connect SDK, stream events
- `electron/services/rag/chunk.ts` — pure chunker
- `electron/services/rag/embedder.ts` — transformers.js wrapper
- `electron/services/rag/store.ts` — LanceDB wrapper
- `electron/services/rag/rag.ts` — indexing + retrieval composition
- `electron/services/conversation.ts` — retrieve -> build prompt -> opencode stream -> IPC
- `src/App.vue`, `src/Settings.vue`, `src/main.ts`, `src/styles.css` — renderer UI (Vue 3)
- `tests/*.test.ts` — unit/integration tests

---

### Task 1: Scaffold Electron + Vite + TS + Vue 3

**Files:** create `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `src/main.ts`, `electron/main.ts`, `electron/preload.ts`.

- [ ] **Step 1: Initialize package and install base deps**

Run from `E:\programe\ai\smart-tab`:
```powershell
bun init -y
bun add electron vue @vitejs/plugin-vue vite typescript
bun add -d vitest vue-tsc @vue/test-utils @types/node electron-builder concurrently wait-on
```

- [ ] **Step 2: Configure `package.json` scripts and packaging**

Set these fields:
```json
{
  "main": "dist-electron/main.js",
  "scripts": {
    "dev": "concurrently -k \"vite\" \"wait-on http://localhost:5173 && electron .\"",
    "build": "vue-tsc --noEmit && vite build",
    "test": "vitest run",
    "package": "electron-builder --win nsis"
  },
  "build": {
    "appId": "com.smarttab.app",
    "productName": "SmartTab",
    "files": ["dist/**", "dist-electron/**", "node_modules/**", "package.json"],
    "asar": true,
    "asarUnpack": ["**/*.node", "node_modules/@lancedb/lancedb/**/*"],
    "win": { "target": "nsis" }
  }
}
```

- [ ] **Step 3: Create config files**

`tsconfig.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "jsx": "preserve",
    "esModuleInterop": true,
    "skipLibCheck": true,
    "types": ["node", "vitest/globals"]
  },
  "include": ["src", "electron", "tests"]
}
```

`vite.config.ts`:
```ts
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
export default defineConfig({ plugins: [vue()] });
```

- [ ] **Step 4: Commit**

```powershell
git init
git add -A
git commit -m "chore: scaffold Electron TypeScript app"
```

---

### Task 2: Config service

**Files:** `electron/services/config.ts`, `tests/config.test.ts`

- [ ] **Step 1: Write tests**

`tests/config.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import { defaultConfig, normalizeAccelerator } from "../electron/services/config";

describe("config", () => {
  it("defaults to Ctrl+Tab", () => {
    expect(defaultConfig().hotkey).toBe("Control+Tab");
  });
  it("normalizes ctrl spelling", () => {
    expect(normalizeAccelerator("ctrl+tab")).toBe("Control+Tab");
  });
});
```

- [ ] **Step 2: Implement config**

`electron/services/config.ts`:
```ts
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

export type AppConfig = {
  hotkey: string;
  retrieveK: number;
  agent: string;
  kbDir: string;
  model: string;
};

export function appDataDir(): string {
  return path.join(process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming"), "smart-tab");
}

export function defaultConfig(): AppConfig {
  const root = appDataDir();
  return {
    hotkey: "Control+Tab",
    retrieveK: 5,
    agent: "build",
    kbDir: path.join(root, "kb"),
    model: "Xenova/all-MiniLM-L6-v2"
  };
}

export function normalizeAccelerator(input: string): string {
  return input
    .split("+")
    .map((p) => p.trim().toLowerCase())
    .map((p) => (p === "ctrl" || p === "control" ? "Control" : p === "tab" ? "Tab" : p))
    .join("+");
}

export function loadConfig(file = path.join(appDataDir(), "config.json")): AppConfig {
  if (!fs.existsSync(file)) return defaultConfig();
  return { ...defaultConfig(), ...JSON.parse(fs.readFileSync(file, "utf8")) };
}

export function saveConfig(config: AppConfig, file = path.join(appDataDir(), "config.json")): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(config, null, 2));
}
```

- [ ] **Step 3: Verify and commit**

Run: `bun test tests/config.test.ts` — expected: 2 passed.

```powershell
git add electron/services/config.ts tests/config.test.ts package.json bun.lockb
git commit -m "feat: add config service"
```

---

### Task 3: Chunker + prompt builder (TDD)

**Files:** `electron/services/rag/chunk.ts`, `electron/services/conversation.ts`, `tests/rag.test.ts`

- [ ] **Step 1: Write tests**

`tests/rag.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import { chunkText } from "../electron/services/rag/chunk";
import { buildPrompt } from "../electron/services/conversation";

describe("chunkText", () => {
  it("returns no chunks for empty input", () => expect(chunkText("", 5, 1)).toEqual([]));
  it("splits with overlap", () => {
    const out = chunkText("w1 w2 w3 w4 w5 w6", 4, 1);
    expect(out.map((c) => c.text)).toEqual(["w1 w2 w3 w4", "w4 w5 w6"]);
  });
});

describe("buildPrompt", () => {
  it("returns raw input when no chunks", () => expect(buildPrompt("hello", [])).toBe("hello"));
  it("injects context before question", () => {
    const out = buildPrompt("what is X?", [{ text: "X is docs", sourcePath: "x.md", score: 0.9 }]);
    expect(out).toContain("X is docs");
    expect(out).toContain("x.md");
    expect(out.indexOf("X is docs")).toBeLessThan(out.indexOf("what is X?"));
  });
});
```

- [ ] **Step 2: Implement chunker and prompt builder**

`electron/services/rag/chunk.ts`:
```ts
export type TextChunk = { text: string; index: number };
export function chunkText(text: string, size = 512, overlap = 64): TextChunk[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const safeSize = Math.max(1, size);
  const stride = Math.max(1, safeSize - overlap);
  const chunks: TextChunk[] = [];
  for (let start = 0, index = 0; start < words.length; start += stride, index += 1) {
    chunks.push({ text: words.slice(start, start + safeSize).join(" "), index });
    if (start + safeSize >= words.length) break;
  }
  return chunks;
}
```

`electron/services/conversation.ts`:
```ts
export type RetrievedChunk = { text: string; sourcePath: string; score: number };
export function buildPrompt(input: string, chunks: RetrievedChunk[]): string {
  if (chunks.length === 0) return input;
  const context = chunks.map((c, i) => `[资料${i + 1}] (来源: ${c.sourcePath})\n${c.text}`).join("\n\n");
  return `你可以参考以下资料回答用户问题：\n\n${context}\n\n---\n用户问题：${input}`;
}
```

- [ ] **Step 3: Verify and commit**

Run: `bun test tests/rag.test.ts` — expected: all pass.

```powershell
git add electron/services/rag/chunk.ts electron/services/conversation.ts tests/rag.test.ts
git commit -m "feat: add chunking and prompt injection"
```

---

### Task 4: Local embedder with Transformers.js

**Files:** `electron/services/rag/embedder.ts`

- [ ] **Step 1: Install dependency**

Run: `bun add @huggingface/transformers`

- [ ] **Step 2: Implement embedder**

`electron/services/rag/embedder.ts`:
```ts
import path from "node:path";
import { env, pipeline } from "@huggingface/transformers";
import { appDataDir } from "../config";

export class Embedder {
  private extractorPromise: Promise<any> | null = null;

  constructor(private readonly model: string) {
    env.cacheDir = path.join(appDataDir(), "models");
  }

  private extractor(): Promise<any> {
    this.extractorPromise ??= pipeline("feature-extraction", this.model, { dtype: "q8" });
    return this.extractorPromise;
  }

  async embed(texts: string[]): Promise<number[][]> {
    const extractor = await this.extractor();
    const output = await extractor(texts.length === 1 ? texts[0] : texts, {
      pooling: "mean",
      normalize: true
    });
    const vectors = output.tolist();
    return texts.length === 1 ? [vectors as number[]] : (vectors as number[][]);
  }
}
```

- [ ] **Step 3: Manual integration check**

Create temporary `scripts/check-embed.ts`, instantiate `Embedder`, embed `hello world`, expect `1 384`, then delete the script.

- [ ] **Step 4: Commit**

```powershell
git add electron/services/rag/embedder.ts package.json bun.lockb
git commit -m "feat: add local Transformers.js embedder"
```

---

### Task 5: LanceDB vector store

**Files:** `electron/services/rag/store.ts`, package deps.

- [ ] **Step 1: Install dependencies**

```powershell
bun add @lancedb/lancedb apache-arrow
bun add -d @electron/rebuild
```

- [ ] **Step 2: Implement vector store**

`electron/services/rag/store.ts`:
```ts
import * as lancedb from "@lancedb/lancedb";
import fs from "node:fs";
import type { RetrievedChunk } from "../conversation";

export type VectorRow = { text: string; sourcePath: string; chunkIndex: number; vector: number[] };

export class VectorStore {
  private tablePromise: Promise<any> | null = null;
  constructor(private readonly dir: string) {}

  private async table(): Promise<any> {
    if (this.tablePromise) return this.tablePromise;
    this.tablePromise = (async () => {
      fs.mkdirSync(this.dir, { recursive: true });
      const db = await lancedb.connect(this.dir);
      try {
        return await db.openTable("documents");
      } catch {
        return await db.createTable("documents", [
          { text: "__seed__", sourcePath: "__seed__", chunkIndex: -1, vector: new Array(384).fill(0) }
        ]);
      }
    })();
    return this.tablePromise;
  }

  async add(rows: VectorRow[]): Promise<void> {
    if (rows.length === 0) return;
    const table = await this.table();
    await table.add(rows);
  }

  async search(vector: number[], k: number): Promise<RetrievedChunk[]> {
    const table = await this.table();
    const hits = await table.vectorSearch(vector).limit(k).toArray();
    return hits
      .filter((h: any) => h.sourcePath !== "__seed__")
      .map((h: any) => ({ text: h.text, sourcePath: h.sourcePath, score: 1 - (h._distance ?? 0) }));
  }
}
```

- [ ] **Step 3: Manual integration check**

Create `scripts/check-store.ts`:
```ts
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../electron/services/rag/store";
const dir = path.join(os.tmpdir(), `smarttab-store-${Date.now()}`);
const store = new VectorStore(dir);
const a = new Array(384).fill(0); a[0] = 1;
const b = new Array(384).fill(0); b[1] = 1;
await store.add([
  { text: "alpha", sourcePath: "a.md", chunkIndex: 0, vector: a },
  { text: "beta", sourcePath: "b.md", chunkIndex: 0, vector: b }
]);
const hits = await store.search(a, 1);
console.log(hits[0]?.text);
```
Run: `bun scripts/check-store.ts` — expected: `alpha`. Delete the script after passing.

- [ ] **Step 4: Commit**

```powershell
git add electron/services/rag/store.ts package.json bun.lockb
git commit -m "feat: add LanceDB vector store"
```

---

### Task 6: RagService composition

**Files:** `electron/services/rag/rag.ts`

- [ ] **Step 1: Implement RagService**

`electron/services/rag/rag.ts`:
```ts
import fs from "node:fs";
import path from "node:path";
import { chunkText } from "./chunk";
import { Embedder } from "./embedder";
import { VectorStore } from "./store";
import type { RetrievedChunk } from "../conversation";

export type IndexStats = { files: number; chunks: number };

export class RagService {
  constructor(private readonly embedder: Embedder, private readonly store: VectorStore) {}

  async indexPaths(paths: string[]): Promise<IndexStats> {
    let files = 0;
    let chunks = 0;
    for (const p of expandSupportedFiles(paths)) {
      const text = fs.readFileSync(p, "utf8");
      const parts = chunkText(text, 512, 64);
      if (parts.length === 0) continue;
      const vectors = await this.embedder.embed(parts.map((c) => c.text));
      await this.store.add(parts.map((c, i) => ({ text: c.text, sourcePath: p, chunkIndex: c.index, vector: vectors[i] })));
      files += 1;
      chunks += parts.length;
    }
    return { files, chunks };
  }

  async retrieve(query: string, k: number): Promise<RetrievedChunk[]> {
    const [vector] = await this.embedder.embed([query]);
    return this.store.search(vector, k);
  }
}

function expandSupportedFiles(paths: string[]): string[] {
  const out: string[] = [];
  for (const p of paths) {
    if (!fs.existsSync(p)) continue;
    const stat = fs.statSync(p);
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(p)) out.push(...expandSupportedFiles([path.join(p, name)]));
    } else if ([".txt", ".md"].includes(path.extname(p).toLowerCase())) {
      out.push(p);
    }
  }
  return out;
}
```

- [ ] **Step 2: Manual integration check**

Create `scripts/check-rag.ts`:
```ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Embedder } from "../electron/services/rag/embedder";
import { VectorStore } from "../electron/services/rag/store";
import { RagService } from "../electron/services/rag/rag";
const root = path.join(os.tmpdir(), `smarttab-rag-${Date.now()}`);
fs.mkdirSync(root, { recursive: true });
const doc = path.join(root, "rust.md");
fs.writeFileSync(doc, "Rust ownership and borrowing prevent data races.");
const rag = new RagService(new Embedder("Xenova/all-MiniLM-L6-v2"), new VectorStore(path.join(root, "db")));
const stats = await rag.indexPaths([doc]);
const hits = await rag.retrieve("borrowing data races", 1);
console.log(stats.files, hits[0]?.sourcePath.endsWith("rust.md"));
```
Run: `bun scripts/check-rag.ts` — expected: `1 true`. Delete the script and temp files after passing.

- [ ] **Step 3: Commit**

```powershell
git add electron/services/rag/rag.ts
git commit -m "feat: compose local RAG service"
```

---

### Task 7: Opencode service using official SDK

**Files:** `electron/services/opencode.ts`

- [ ] **Step 1: Install dependency**

Run: `bun add @opencode-ai/sdk`

- [ ] **Step 2: Implement service**

`electron/services/opencode.ts`:
```ts
import { spawn, type ChildProcess } from "node:child_process";
import { createOpencodeClient } from "@opencode-ai/sdk";

export type AgentDelta = { type: "text"; text: string } | { type: "done" } | { type: "error"; error: string };

export class OpencodeService {
  private child: ChildProcess | null = null;
  private client: ReturnType<typeof createOpencodeClient> | null = null;
  private sessionId: string | null = null;

  constructor(private readonly port = 4097, private readonly agent = "build") {}

  async start(): Promise<void> {
    this.child = spawn("opencode", ["serve", "--port", String(this.port), "--hostname", "127.0.0.1"], {
      stdio: "ignore",
      windowsHide: true
    });
    this.client = createOpencodeClient({ baseUrl: `http://127.0.0.1:${this.port}` });
    await this.waitHealth();
  }

  async *send(prompt: string): AsyncGenerator<AgentDelta> {
    if (!this.client) throw new Error("opencode not started");
    if (!this.sessionId) {
      const session = await this.client.session.create({ body: { title: "SmartTab" } });
      this.sessionId = (session as any).data?.id ?? (session as any).id;
    }
    const events = await this.client.event.subscribe();
    void this.client.session.prompt({
      path: { id: this.sessionId },
      body: { agent: this.agent, parts: [{ type: "text", text: prompt }] }
    });
    for await (const event of (events as any).stream) {
      if (event.type === "message.part.updated" && event.properties?.delta) {
        yield { type: "text", text: String(event.properties.delta) };
      }
      if (event.type === "session.idle") {
        yield { type: "done" };
        break;
      }
    }
  }

  async stop(): Promise<void> {
    this.child?.kill();
    this.child = null;
  }

  private async waitHealth(): Promise<void> {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      try {
        const r = await fetch(`http://127.0.0.1:${this.port}/global/health`);
        if (r.ok) return;
      } catch {}
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error("opencode health timeout");
  }
}
```

- [ ] **Step 3: Manual integration check**

Create `scripts/check-opencode.ts`:
```ts
import { OpencodeService } from "../electron/services/opencode";
const svc = new OpencodeService(4097, "build");
await svc.start();
for await (const d of svc.send("Say the word PONG and nothing else.")) {
  if (d.type === "text") process.stdout.write(d.text);
  if (d.type === "done") break;
}
await svc.stop();
```
Run: `bun scripts/check-opencode.ts` (requires opencode installed and a configured model) — expected: streamed text containing PONG. Delete the script after passing.

- [ ] **Step 4: Commit**

```powershell
git add electron/services/opencode.ts package.json bun.lockb
git commit -m "feat: add opencode SDK streaming service"
```

---

### Task 8: Hotkey and window services

**Files:** `electron/services/hotkey.ts`, `electron/services/window.ts`

- [ ] **Step 1: Implement HotkeyService**

`electron/services/hotkey.ts`:
```ts
import { globalShortcut } from "electron";
import { normalizeAccelerator } from "./config";

export class HotkeyService {
  private current: string | null = null;

  register(accelerator: string, callback: () => void): boolean {
    this.unregister();
    const normalized = normalizeAccelerator(accelerator);
    const ok = globalShortcut.register(normalized, callback);
    if (ok) this.current = normalized;
    return ok;
  }

  unregister(): void {
    if (this.current) globalShortcut.unregister(this.current);
    this.current = null;
  }
}
```

- [ ] **Step 2: Implement WindowService**

`electron/services/window.ts`:
```ts
import path from "node:path";
import { BrowserWindow, screen } from "electron";

export class WindowService {
  private win: BrowserWindow | null = null;

  create(): BrowserWindow {
    this.win = new BrowserWindow({
      width: 680,
      height: 500,
      show: false,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        contextIsolation: true,
        nodeIntegration: false
      }
    });
    if (process.env.VITE_DEV_SERVER_URL) this.win.loadURL(process.env.VITE_DEV_SERVER_URL);
    else this.win.loadFile(path.join(__dirname, "../dist/index.html"));
    this.win.on("blur", () => this.win?.hide());
    return this.win;
  }

  show(): void {
    if (!this.win) return;
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const { x, y, width, height } = display.workArea;
    const [w, h] = this.win.getSize();
    this.win.setPosition(Math.round(x + width / 2 - w / 2), Math.round(y + height / 3 - h / 2));
    this.win.show();
    this.win.focus();
  }
}
```

- [ ] **Step 3: Commit**

```powershell
git add electron/services/hotkey.ts electron/services/window.ts
git commit -m "feat: add global hotkey and popup window services"
```

---

### Task 9: Preload API and renderer UI

**Files:** `electron/preload.ts`, `src/App.vue`, `src/main.ts`, `src/env.d.ts`, `src/styles.css`, `index.html`

- [ ] **Step 1: Implement preload bridge**

`electron/preload.ts`:
```ts
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("smartTab", {
  ask: (input: string) => ipcRenderer.invoke("ask", input),
  onDelta: (cb: (delta: { type: string; text?: string; error?: string }) => void) => {
    const listener = (_: unknown, payload: any) => cb(payload);
    ipcRenderer.on("agent:delta", listener);
    return () => ipcRenderer.off("agent:delta", listener);
  },
  hide: () => ipcRenderer.invoke("window:hide")
});
```

- [ ] **Step 2: Declare the window bridge types**

`src/env.d.ts`:
```ts
/// <reference types="vite/client" />

export type AgentDelta = { type: string; text?: string; error?: string };

declare global {
  interface Window {
    smartTab: {
      ask(input: string): Promise<void>;
      onDelta(cb: (delta: AgentDelta) => void): () => void;
      hide(): Promise<void>;
    };
    smartTabSettings: {
      getConfig(): Promise<Record<string, unknown>>;
      saveConfig(c: Record<string, unknown>): Promise<void>;
      indexPaths(paths: string[]): Promise<{ files: number; chunks: number }>;
    };
  }
}
```

- [ ] **Step 3: Implement the Vue 3 popup component**

`src/App.vue`:
```vue
<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from "vue";

type Message = { role: "user" | "assistant"; text: string };

const input = ref("");
const messages = ref<Message[]>([]);
let unsubscribe: (() => void) | null = null;

onMounted(() => {
  unsubscribe = window.smartTab.onDelta((d) => {
    if (d.type === "text") {
      const last = messages.value[messages.value.length - 1];
      if (last?.role === "assistant") last.text += d.text ?? "";
    }
  });
});

onBeforeUnmount(() => unsubscribe?.());

async function submit() {
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  messages.value.push({ role: "user", text }, { role: "assistant", text: "" });
  await window.smartTab.ask(text);
}

function onKey(e: KeyboardEvent) {
  if (e.key === "Enter") void submit();
  if (e.key === "Escape") void window.smartTab.hide();
}
</script>

<template>
  <div class="shell">
    <input
      v-model="input"
      autofocus
      placeholder="问点什么…"
      @keydown="onKey"
    />
    <div class="messages">
      <div v-for="(m, i) in messages" :key="i" :class="m.role">{{ m.text }}</div>
    </div>
  </div>
</template>
```

- [ ] **Step 4: Implement the renderer entry and html**

`src/main.ts`:
```ts
import { createApp } from "vue";
import App from "./App.vue";
import "./styles.css";
createApp(App).mount("#app");
```

`index.html`:
```html
<div id="app"></div><script type="module" src="/src/main.ts"></script>
```

`src/styles.css`:
```css
:root { color-scheme: dark; }
html, body { margin: 0; background: transparent; font-family: "Segoe UI", system-ui, sans-serif; }
.shell {
  margin: 0 auto;
  max-width: 640px;
  background: rgba(30, 30, 34, 0.85);
  backdrop-filter: blur(20px);
  border-radius: 14px;
  box-shadow: 0 12px 48px rgba(0, 0, 0, 0.5);
  padding: 14px;
}
.shell input {
  width: 100%;
  box-sizing: border-box;
  font-size: 20px;
  padding: 10px 12px;
  border: none;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.06);
  color: #f2f2f2;
  outline: none;
}
.messages { margin-top: 10px; max-height: 360px; overflow-y: auto; }
.user { font-weight: 600; margin-top: 10px; color: #f2f2f2; }
.assistant { white-space: pre-wrap; margin-top: 4px; color: #cfd2d6; }
```

- [ ] **Step 5: Commit**

```powershell
git add electron/preload.ts src/App.vue src/main.ts src/env.d.ts src/styles.css index.html
git commit -m "feat: add Spotlight Vue renderer UI"
```

---

### Task 10: Main process wiring

**Files:** `electron/main.ts`

- [ ] **Step 1: Wire app lifecycle, services, tray, IPC**

`electron/main.ts`:
```ts
import { app, ipcMain, Menu, Tray } from "electron";
import { loadConfig } from "./services/config";
import { WindowService } from "./services/window";
import { HotkeyService } from "./services/hotkey";
import { Embedder } from "./services/rag/embedder";
import { VectorStore } from "./services/rag/store";
import { RagService } from "./services/rag/rag";
import { OpencodeService } from "./services/opencode";
import { buildPrompt } from "./services/conversation";

let tray: Tray | null = null;

app.whenReady().then(async () => {
  const config = loadConfig();
  const windows = new WindowService();
  const win = windows.create();
  const hotkey = new HotkeyService();
  const rag = new RagService(new Embedder(config.model), new VectorStore(config.kbDir));
  const opencode = new OpencodeService(4097, config.agent);
  await opencode.start();

  if (!hotkey.register(config.hotkey, () => windows.show())) {
    console.error(`Failed to register hotkey: ${config.hotkey}`);
  }

  ipcMain.handle("window:hide", () => win.hide());
  ipcMain.handle("ask", async (event, input: string) => {
    const chunks = await rag.retrieve(input, config.retrieveK).catch(() => []);
    const prompt = buildPrompt(input, chunks);
    for await (const delta of opencode.send(prompt)) {
      event.sender.send("agent:delta", delta);
    }
  });

  tray = new Tray(process.execPath);
  tray.setToolTip("SmartTab");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Show", click: () => windows.show() },
    { label: "Quit", click: () => app.quit() }
  ]));

  app.on("will-quit", async () => {
    hotkey.unregister();
    await opencode.stop();
  });
});
```

- [ ] **Step 2: Verify dev launch**

Run: `bun run dev` — expected: app starts in tray, Ctrl+Tab shows the popup.

- [ ] **Step 3: Commit**

```powershell
git add electron/main.ts
git commit -m "feat: wire Electron main process services"
```

---

### Task 11: Settings surface for hotkey and RAG indexing

**Files:** `electron/main.ts`, `electron/preload.ts`, `src/Settings.vue`, `src/App.vue`, `src/styles.css`

- [ ] **Step 1: Register settings/index IPC handlers**

In `electron/main.ts`, add `saveConfig` to the config import and register these handlers inside `app.whenReady()` (after the existing `ask` handler):
```ts
ipcMain.handle("config:get", () => loadConfig());
ipcMain.handle("config:save", (_, next) => saveConfig(next));
ipcMain.handle("rag:index", async (_, paths: string[]) => rag.indexPaths(paths));
```
Update the config import line to: `import { loadConfig, saveConfig } from "./services/config";`

- [ ] **Step 2: Expose the settings bridge in preload**

Append to `electron/preload.ts` (the `Window["smartTabSettings"]` type is already declared in `src/env.d.ts` from Task 9):
```ts
contextBridge.exposeInMainWorld("smartTabSettings", {
  getConfig: () => ipcRenderer.invoke("config:get"),
  saveConfig: (c: unknown) => ipcRenderer.invoke("config:save", c),
  indexPaths: (paths: string[]) => ipcRenderer.invoke("rag:index", paths)
});
```

- [ ] **Step 3: Add the Settings Vue component**

Create `src/Settings.vue`:
```vue
<script setup lang="ts">
import { onMounted, ref } from "vue";

type Config = { hotkey: string; retrieveK: number; agent: string; model: string; kbDir: string };

const emit = defineEmits<{ close: [] }>();
const cfg = ref<Config | null>(null);
const indexPath = ref("");
const status = ref("");

onMounted(async () => {
  cfg.value = (await window.smartTabSettings.getConfig()) as unknown as Config;
});

async function index() {
  const s = await window.smartTabSettings.indexPaths([indexPath.value]);
  status.value = `indexed ${s.files} files, ${s.chunks} chunks`;
}

async function save() {
  if (cfg.value) await window.smartTabSettings.saveConfig(cfg.value as unknown as Record<string, unknown>);
  emit("close");
}
</script>

<template>
  <div v-if="cfg" class="settings">
    <label>Hotkey <input v-model="cfg.hotkey" /></label>
    <label>Top-K <input type="number" v-model.number="cfg.retrieveK" /></label>
    <label>Agent <input v-model="cfg.agent" /></label>
    <label>Model <input v-model="cfg.model" /></label>
    <label>KB Dir <input v-model="cfg.kbDir" /></label>
    <div class="index-row">
      <input v-model="indexPath" placeholder="path to .md/.txt or folder" />
      <button @click="index">Index</button>
    </div>
    <div class="status">{{ status }}</div>
    <div class="actions">
      <button @click="save">Save</button>
      <button @click="emit('close')">Close</button>
    </div>
  </div>
</template>
```

- [ ] **Step 4: Toggle Settings from App.vue**

In `src/App.vue`, add `import Settings from "./Settings.vue";`, a `const showSettings = ref(false);`, a gear button (`<button class="gear" @click="showSettings = true">⚙</button>`) in the template, and render `<Settings v-if="showSettings" @close="showSettings = false" />`.

- [ ] **Step 5: Verify manually**

Run `bun run dev`, open settings, change hotkey to another Electron accelerator, save, restart app, confirm new hotkey works.

- [ ] **Step 6: Commit**

```powershell
git add electron/main.ts electron/preload.ts src/Settings.vue src/App.vue src/styles.css
git commit -m "feat: add minimal settings and indexing controls"
```

---

### Task 12: Packaging and final verification

**Files:** `package.json` (already configured in Task 1); no new source files — this task only builds, tests, rebuilds native modules, packages, and runs the manual smoke test.

- [ ] **Step 1: Build**

Run:
```powershell
bun run build
```
Expected: TypeScript + Vite build succeeds.

- [ ] **Step 2: Tests**

Run:
```powershell
bun test
```
Expected: all unit tests pass.

- [ ] **Step 3: Rebuild native modules for Electron**

Run:
```powershell
npx electron-rebuild -f -w @lancedb/lancedb
```
Expected: completes without native rebuild errors.

- [ ] **Step 4: Package Windows installer**

Run:
```powershell
bun run package
```
Expected: `dist/` contains NSIS installer or unpacked app. Confirm `@lancedb/lancedb` native `.node` file is outside `app.asar` (under `app.asar.unpacked`).

- [ ] **Step 5: Manual end-to-end smoke test**

1. Confirm `opencode --version` works.
2. Launch the packaged app.
3. Press `Ctrl+Tab`; popup appears centered.
4. Ask a simple question; response streams.
5. Add a `.md` file to the knowledge base; index it.
6. Ask about content in the file; response uses retrieved context.
7. Press Esc; popup hides, tray remains.
8. Quit from tray; confirm no `opencode serve` child process remains.

- [ ] **Step 6: Final commit**

```powershell
git add -A
git commit -m "chore: verify and package Electron MVP"
```

---

## Explicit Deferrals

Not in this MVP: double-TAB, Rust/Tauri, PDF/Word parsing, multiple knowledge bases, insertion into focused app, MCP-tool retrieval, custom command-template layer, embedded opencode binary, fully offline installer with bundled models.

## Self-Review Notes

- Spec coverage: hotkey/window -> Tasks 8/10/11; RAG -> Tasks 3-6; opencode -> Task 7/10; UI -> Task 9/11; packaging/native modules -> Task 12.
- No `fastembed` dependency appears; this plan uses `@huggingface/transformers` as required by research.
- The only native module is `@lancedb/lancedb`; packaging tasks include `@electron/rebuild` and `asarUnpack`.

