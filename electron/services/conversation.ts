export type RetrievedChunk = { text: string; sourcePath: string; score: number };
export function buildPrompt(input: string, chunks: RetrievedChunk[]): string {
  if (chunks.length === 0) return input;
  const context = chunks.map((c, i) => `[资料${i + 1}] (来源: ${c.sourcePath})\n${c.text}`).join("\n\n");
  return `你可以参考以下资料回答用户问题：\n\n${context}\n\n---\n用户问题：${input}`;
}
