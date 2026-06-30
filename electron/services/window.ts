import path from "node:path";
import { fileURLToPath } from "node:url";
import { BrowserWindow, screen } from "electron";

const baseDir = path.dirname(fileURLToPath(import.meta.url));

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
        preload: path.join(baseDir, "preload.mjs"),
        contextIsolation: true,
        nodeIntegration: false
      }
    });
    if (process.env.VITE_DEV_SERVER_URL) this.win.loadURL(process.env.VITE_DEV_SERVER_URL);
    else this.win.loadFile(path.join(baseDir, "../dist/index.html"));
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
