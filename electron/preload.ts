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
