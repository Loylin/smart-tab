export type TextChunk = { text: string; index: number };
export function chunkText(text: string, size = 512, overlap = 64): TextChunk[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const safeSize = Math.max(1, size);
  const stride = Math.max(1, safeSize - overlap);
  const chunks: TextChunk[] = [];
  for (let start = 0, index = 0; start < words.length; start += stride, index += 1) {
    chunks.push({ text: words.slice(start, start + safeSize).join(" "), index });
    if (start + safeSize >= words.length) break;
  }
  return chunks;
}
