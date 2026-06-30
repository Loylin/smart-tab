import * as lancedb from "@lancedb/lancedb";
import fs from "node:fs";
import type { RetrievedChunk } from "../conversation";

export type VectorRow = { text: string; sourcePath: string; chunkIndex: number; vector: number[] };

export class VectorStore {
  private tablePromise: Promise<any> | null = null;
  constructor(private readonly dir: string) {}

  private async table(): Promise<any> {
    if (this.tablePromise) return this.tablePromise;
    this.tablePromise = (async () => {
      fs.mkdirSync(this.dir, { recursive: true });
      const db = await lancedb.connect(this.dir);
      try {
        return await db.openTable("documents");
      } catch {
        return await db.createTable("documents", [
          { text: "__seed__", sourcePath: "__seed__", chunkIndex: -1, vector: new Array(384).fill(0) }
        ]);
      }
    })();
    return this.tablePromise;
  }

  async add(rows: VectorRow[]): Promise<void> {
    if (rows.length === 0) return;
    const table = await this.table();
    await table.add(rows);
  }

  async search(vector: number[], k: number): Promise<RetrievedChunk[]> {
    const table = await this.table();
    const hits = await table.vectorSearch(vector).limit(k).toArray();
    return hits
      .filter((h: any) => h.sourcePath !== "__seed__")
      .map((h: any) => ({ text: h.text, sourcePath: h.sourcePath, score: 1 - (h._distance ?? 0) }));
  }
}
