import { app, ipcMain, Menu, Tray } from "electron";
import { loadConfig, saveConfig } from "./services/config";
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

  ipcMain.handle("config:get", () => loadConfig());
  ipcMain.handle("config:save", (_, next) => saveConfig(next));
  ipcMain.handle("rag:index", async (_, paths: string[]) => rag.indexPaths(paths));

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
