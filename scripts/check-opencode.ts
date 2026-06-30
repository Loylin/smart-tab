import { OpencodeService } from "../electron/services/opencode";

const svc = new OpencodeService(4097, "build");
await svc.start();
for await (const d of svc.send("Say the word PONG and nothing else.")) {
  if (d.type === "text") process.stdout.write(d.text);
  if (d.type === "done") break;
}
await svc.stop();
