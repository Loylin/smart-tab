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
