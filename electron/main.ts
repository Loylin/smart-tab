import { app, ipcMain, Menu, nativeImage, Tray } from "electron";
import { loadConfig, saveConfig } from "./services/config";
import { WindowService } from "./services/window";
import { HotkeyService } from "./services/hotkey";
import { Embedder } from "./services/rag/embedder";
import { VectorStore } from "./services/rag/store";
import { RagService } from "./services/rag/rag";
import { OpencodeService } from "./services/opencode";
import { buildPrompt } from "./services/conversation";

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
    const trayIcon = nativeImage.createFromDataURL(
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAABOUlEQVR4Aa3BsWrCQACA4f/i1EEqBQkcBSeHOBw45Bnc8gyOZnNxLOjcB4ili0OFLi7Z3F26HphQnIRy4GgztFPSFC5QxFbBfh+XEhyQUhX8wRgt+EHwg5SqoBSGfYKgh+e1+ZamG+J4SRTN+GaMFlgCS0pVtFq3TKf3KNXhGK0TBoMR2+0bxmhBqUZJSlVQen5+QKkOv3HdJr7fZT5fUK+74yzbTRysMOyjVIdTlOoQhn0qDlYQ9DhXEPSoOFie1+Zcntem4nAhBytNN5wrTTdUHKw4XnKuOF5ScbCiaIbWCadonRBFMyo1Slm2m9Tr7ni1esH3u7huk2O0ThgMRuz37xijBaUaVpbtJnl+NZ7PF3x8fNJoXHNz0yDPc9brVx4fnxgO79jv3zFGCyzBASlVwR+M0YL/9AU33W5gcHnXGgAAAABJRU5ErkJggg=="
    );
    console.log("tray icon size:", trayIcon.getSize(), "empty:", trayIcon.isEmpty());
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
