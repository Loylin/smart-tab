import fs from "node:fs";
import path from "node:path";
import { chunkText } from "./chunk";
import { Embedder } from "./embedder";
import { VectorStore } from "./store";
import type { RetrievedChunk } from "../conversation";

export type IndexStats = { files: number; chunks: number };

export class RagService {
  constructor(private readonly embedder: Embedder, private readonly store: VectorStore) {}

  async indexPaths(paths: string[]): Promise<IndexStats> {
    let files = 0;
    let chunks = 0;
    for (const p of expandSupportedFiles(paths)) {
      const text = fs.readFileSync(p, "utf8");
      const parts = chunkText(text, 512, 64);
      if (parts.length === 0) continue;
      const vectors = await this.embedder.embed(parts.map((c) => c.text));
      await this.store.add(parts.map((c, i) => ({ text: c.text, sourcePath: p, chunkIndex: c.index, vector: vectors[i] })));
      files += 1;
      chunks += parts.length;
    }
    return { files, chunks };
  }

  async retrieve(query: string, k: number): Promise<RetrievedChunk[]> {
    const [vector] = await this.embedder.embed([query]);
    return this.store.search(vector, k);
  }
}

function expandSupportedFiles(paths: string[]): string[] {
  const out: string[] = [];
  for (const p of paths) {
    if (!fs.existsSync(p)) continue;
    const stat = fs.statSync(p);
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(p)) out.push(...expandSupportedFiles([path.join(p, name)]));
    } else if ([".txt", ".md"].includes(path.extname(p).toLowerCase())) {
      out.push(p);
    }
  }
  return out;
}
