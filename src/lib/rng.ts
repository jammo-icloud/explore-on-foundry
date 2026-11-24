/**
 * Deterministic RNG helpers (FNV-1a hashing, mulberry32): identical
 * (seed, ...keys) gives an identical sequence,
 * with no wall clock and no global state.
 */

/** 32-bit FNV-1a over the parts, with a separator between parts. */
export function hash32(...parts: Array<string | number>): number {
  let h = 0x811c9dc5;
  for (const part of parts) {
    const s = typeof part === 'number' ? String(part) : part;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    h ^= 0x1f;
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Mulberry32: uniform doubles in [0, 1). */
export function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function rngFor(...parts: Array<string | number>): () => number {
  return mulberry32(hash32(...parts));
}

export function rngFloat(rng: () => number, min: number, max: number): number {
  return min + rng() * (max - min);
}

export function rngWeighted<T>(rng: () => number, arr: ReadonlyArray<T>, weights: ReadonlyArray<number>): T {
  const total = weights.reduce((a, b) => a + b, 0);
  let target = rng() * total;
  for (let i = 0; i < arr.length; i++) {
    target -= weights[i];
    if (target <= 0) return arr[i];
  }
  return arr[arr.length - 1];
}
