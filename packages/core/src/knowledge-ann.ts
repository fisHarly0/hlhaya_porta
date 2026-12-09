/**
 * 确定性多表 SimHash LSH（局部敏感哈希）近似最近邻桶索引与 1-bit 多探测辅助器。
 * 向量规模 <= ANN_THRESHOLD 时走精确全量扫表；超过阈值后先通过 4 张 8-bit 表召回候选集再精确重排。
 */

export const ANN_TABLE_COUNT = 4;
export const ANN_BITS = 8;
export const ANN_THRESHOLD = 256;

function mixSignBit(tableIdx: number, bitIdx: number, dimIdx: number): number {
  let h = (tableIdx + 1) * 0x9e3779b1 ^ (bitIdx + 1) * 0x85ebca77 ^ (dimIdx + 1) * 0xc2b2ae3d;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h & 1) === 0 ? 1 : -1;
}

export function shouldUseAnnIndex(embeddedChunkCount: number): boolean {
  return embeddedChunkCount > ANN_THRESHOLD;
}

/**
 * 将归一化或任意维浮点向量映射为 ANN_TABLE_COUNT 个 0..255 的无符号桶键。
 */
export function computeSimHashBuckets(vec: Float32Array): number[] {
  const buckets = new Array<number>(ANN_TABLE_COUNT).fill(0);
  const dims = vec.length;
  if (dims === 0) return buckets;

  for (let t = 0; t < ANN_TABLE_COUNT; t++) {
    let key = 0;
    for (let b = 0; b < ANN_BITS; b++) {
      let acc = 0;
      for (let d = 0; d < dims; d++) {
        acc += vec[d]! * mixSignBit(t, b, d);
      }
      if (acc >= 0) {
        key |= 1 << b;
      }
    }
    buckets[t] = key & 0xff;
  }
  return buckets;
}

/**
 * 展开精确桶 + 全部 1-bit Hamming 邻近桶（每表共 1 + 8 = 9 个桶）。
 */
export function expandMultiProbeBuckets(bucket: number): number[] {
  const key = bucket & 0xff;
  const out = [key];
  for (let b = 0; b < ANN_BITS; b++) {
    out.push(key ^ (1 << b));
  }
  return out;
}
