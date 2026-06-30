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
