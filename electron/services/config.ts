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
