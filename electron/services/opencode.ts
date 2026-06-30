import { spawn, type ChildProcess } from "node:child_process";
import { createOpencodeClient } from "@opencode-ai/sdk";

export type AgentDelta =
  | { type: "text"; text: string }
  | { type: "done" }
  | { type: "error"; error: string };

export class OpencodeService {
  private child: ChildProcess | null = null;
  private client: ReturnType<typeof createOpencodeClient> | null = null;
  private sessionId: string | null = null;

  constructor(
    private readonly port = 4097,
    private readonly agent = "build",
  ) {}

  async start(): Promise<void> {
    this.child = spawn("opencode", ["serve", "--port", String(this.port), "--hostname", "127.0.0.1"], {
      stdio: "ignore",
      windowsHide: true,
    });

    // Catch spawn ENOENT (opencode not installed) or early crash.
    // Without this listener, the "error" event would crash the main process.
    const spawnOk = await new Promise<boolean>((resolve) => {
      this.child!.once("error", () => resolve(false));
      this.child!.once("spawn", () => resolve(true));
    });
    if (!spawnOk) {
      this.child = null;
      throw new Error("opencode 未安装或不在 PATH 中");
    }

    this.client = createOpencodeClient({ baseUrl: `http://127.0.0.1:${this.port}` });
    await this.waitHealth();
  }

  async *send(prompt: string): AsyncGenerator<AgentDelta> {
    if (!this.client) throw new Error("opencode not started");

    if (!this.sessionId) {
      const session = (await this.client.session.create({ body: { title: "SmartTab" } })) as any;
      this.sessionId = session?.id ?? session?.data?.id;
    }

    const events = (await this.client.event.subscribe()) as any;
    const stream = events.stream as AsyncGenerator<any>;

    void this.client.session.prompt({
      path: { id: this.sessionId! },
      body: { agent: this.agent, parts: [{ type: "text", text: prompt }] },
    });

    for await (const event of stream) {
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
      } catch {
        // not ready yet
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error("opencode health timeout");
  }
}
