import path from "node:path";
import { env, pipeline } from "@huggingface/transformers";
import { appDataDir } from "../config";

export class Embedder {
  private extractorPromise: Promise<any> | null = null;

  constructor(private readonly model: string) {
    env.remoteHost = "https://hf-mirror.com/";
    env.cacheDir = path.join(appDataDir(), "models");
  }

  private extractor(): Promise<any> {
    this.extractorPromise ??= pipeline("feature-extraction", this.model, { dtype: "q8" });
    return this.extractorPromise;
  }

  async embed(texts: string[]): Promise<number[][]> {
    const extractor = await this.extractor();
    const output = await extractor(texts.length === 1 ? texts[0] : texts, {
      pooling: "mean",
      normalize: true
    });
    const vectors = output.tolist();
    return texts.length === 1 ? [vectors as number[]] : (vectors as number[][]);
  }
}
