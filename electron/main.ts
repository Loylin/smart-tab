import { app, ipcMain, Menu, nativeImage, Tray } from "electron";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, saveConfig } from "./services/config";
import { WindowService } from "./services/window";
import { HotkeyService } from "./services/hotkey";
import { Embedder } from "./services/rag/embedder";
import { VectorStore } from "./services/rag/store";
import { RagService } from "./services/rag/rag";
import { OpencodeService } from "./services/opencode";
import { buildPrompt } from "./services/conversation";

const baseDir = path.dirname(fileURLToPath(import.meta.url));
let tray: Tray | null = null;
let opencodeAvailable = false;

app.whenReady().then(async () => {
  const config = loadConfig();
  const windows = new WindowService();
  const win = windows.create();
  const hotkey = new HotkeyService();
  const rag = new RagService(new Embedder(config.model), new VectorStore(config.kbDir));
  const opencode = new OpencodeService(4097, config.agent);

  try {
    await opencode.start();
    opencodeAvailable = true;
    console.log("opencode ready");
  } catch (e) {
    console.error("opencode unavailable:", e);
  }

  if (!hotkey.register(config.hotkey, () => windows.show())) {
    console.error(`Failed to register hotkey: ${config.hotkey}`);
  }

  ipcMain.handle("window:hide", () => win.hide());
  ipcMain.handle("ask", async (event, input: string) => {
    if (!opencodeAvailable) {
      event.sender.send("agent:delta", { type: "error", error: "opencode 未连接 — 请确保 opencode 已安装并运行" });
      event.sender.send("agent:delta", { type: "done" });
      return;
    }
    try {
      const chunks = await rag.retrieve(input, config.retrieveK).catch(() => []);
      const prompt = buildPrompt(input, chunks);
      for await (const delta of opencode.send(prompt)) {
        event.sender.send("agent:delta", delta);
      }
    } catch (e) {
      event.sender.send("agent:delta", { type: "error", error: String(e) });
      event.sender.send("agent:delta", { type: "done" });
    }
  });

  ipcMain.handle("config:get", () => loadConfig());
  ipcMain.handle("config:save", (_, next) => saveConfig(next));
  ipcMain.handle("rag:index", async (_, paths: string[]) => rag.indexPaths(paths));

  // System tray (only create once)
  if (!tray) {
    const iconPath = path.resolve(baseDir, "..", "electron", "assets", "icon.png");
    const trayIcon = nativeImage.createFromPath(iconPath);
    if (trayIcon.isEmpty()) {
      // Fallback: minimal 1x1 pixel (invisible but functional)
      trayIcon.addRepresentation({ scaleFactor: 1, buffer: Buffer.alloc(4), width: 1, height: 1 });
    }
    tray = new Tray(trayIcon);
    tray.setToolTip("SmartTab");
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: "Show", click: () => windows.show() },
      { label: "Quit", click: () => app.quit() }
    ]));
  }

  app.on("will-quit", async () => {
    hotkey.unregister();
    tray?.destroy();
    tray = null;
    await opencode.stop();
  });
});
