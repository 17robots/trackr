// Zero-dependency ISO/IEC 18004 QR Code SVG generator (Byte mode, ECC Level L,
// Versions 1..10, up to 271 UTF-8 bytes). Used for offline-safe device pairing
// and invite link QR codes without any external CDN.

// Per-version table for ECC Level L: [totalCodewords, ecPerBlock, numBlocks, alignmentCenters]
interface QrVersionSpec {
  version: number;
  size: number;
  dataCodewords: number;
  ecPerBlock: number;
  blocksGroup1: number;
  dataPerBlock1: number;
  blocksGroup2: number;
  dataPerBlock2: number;
  align: number[];
}

const VERSIONS: QrVersionSpec[] = [
  { version: 1, size: 21, dataCodewords: 19, ecPerBlock: 7, blocksGroup1: 1, dataPerBlock1: 19, blocksGroup2: 0, dataPerBlock2: 0, align: [] },
  { version: 2, size: 25, dataCodewords: 34, ecPerBlock: 10, blocksGroup1: 1, dataPerBlock1: 34, blocksGroup2: 0, dataPerBlock2: 0, align: [6, 18] },
  { version: 3, size: 29, dataCodewords: 55, ecPerBlock: 15, blocksGroup1: 1, dataPerBlock1: 55, blocksGroup2: 0, dataPerBlock2: 0, align: [6, 22] },
  { version: 4, size: 33, dataCodewords: 80, ecPerBlock: 20, blocksGroup1: 1, dataPerBlock1: 80, blocksGroup2: 0, dataPerBlock2: 0, align: [6, 26] },
  { version: 5, size: 37, dataCodewords: 108, ecPerBlock: 26, blocksGroup1: 1, dataPerBlock1: 108, blocksGroup2: 0, dataPerBlock2: 0, align: [6, 30] },
  { version: 6, size: 41, dataCodewords: 136, ecPerBlock: 18, blocksGroup1: 2, dataPerBlock1: 68, blocksGroup2: 0, dataPerBlock2: 0, align: [6, 34] },
  { version: 7, size: 45, dataCodewords: 156, ecPerBlock: 20, blocksGroup1: 2, dataPerBlock1: 78, blocksGroup2: 0, dataPerBlock2: 0, align: [6, 22, 38] },
  { version: 8, size: 49, dataCodewords: 194, ecPerBlock: 24, blocksGroup1: 2, dataPerBlock1: 97, blocksGroup2: 0, dataPerBlock2: 0, align: [6, 24, 42] },
  { version: 9, size: 53, dataCodewords: 232, ecPerBlock: 30, blocksGroup1: 2, dataPerBlock1: 116, blocksGroup2: 0, dataPerBlock2: 0, align: [6, 26, 46] },
  { version: 10, size: 57, dataCodewords: 274, ecPerBlock: 18, blocksGroup1: 2, dataPerBlock1: 68, blocksGroup2: 2, dataPerBlock2: 69, align: [6, 28, 50] },
];

// GF(256) with primitive polynomial 0x11d
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    for (let j = 0; j < ecCount - 1; j++) rem[j] = rem[j + 1];
    rem[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

function pickVersion(byteLen: number): QrVersionSpec | null {
  for (const spec of VERSIONS) {
    const countBits = spec.version <= 9 ? 8 : 16;
    const totalBits = 4 + countBits + byteLen * 8;
    if (Math.ceil(totalBits / 8) <= spec.dataCodewords) return spec;
  }
  return null;
}

function encodeDataCodewords(bytes: Uint8Array, spec: QrVersionSpec): Uint8Array {
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  // Mode 0100 = Byte
  pushBits(0b0100, 4);
  pushBits(bytes.length, spec.version <= 9 ? 8 : 16);
  for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);
  const maxBits = spec.dataCodewords * 8;
  const term = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < term; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const out = new Uint8Array(spec.dataCodewords);
  const usedBytes = bits.length / 8;
  for (let i = 0; i < usedBytes; i++) {
    let v = 0;
    for (let b = 0; b < 8; b++) v = (v << 1) | bits[i * 8 + b];
    out[i] = v;
  }
  const padBytes = [0xec, 0x11];
  for (let i = usedBytes; i < spec.dataCodewords; i++) {
    out[i] = padBytes[(i - usedBytes) % 2];
  }
  return out;
}

function interleaveBlocks(data: Uint8Array, spec: QrVersionSpec): Uint8Array {
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let i = 0; i < spec.blocksGroup1; i++) {
    const blk = data.subarray(offset, offset + spec.dataPerBlock1);
    offset += spec.dataPerBlock1;
    dataBlocks.push(blk);
    ecBlocks.push(rsRemainder(blk, spec.ecPerBlock));
  }
  for (let i = 0; i < spec.blocksGroup2; i++) {
    const blk = data.subarray(offset, offset + spec.dataPerBlock2);
    offset += spec.dataPerBlock2;
    dataBlocks.push(blk);
    ecBlocks.push(rsRemainder(blk, spec.ecPerBlock));
  }
  const maxData = Math.max(spec.dataPerBlock1, spec.dataPerBlock2);
  const totalLen = data.length + ecBlocks.length * spec.ecPerBlock;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (let i = 0; i < maxData; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) out[pos++] = blk[i];
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const ec of ecBlocks) out[pos++] = ec[i];
  }
  return out;
}

function formatBitsL(mask: number): number {
  // ECC Level L = 01
  const data = (0b01 << 3) | (mask & 0b111);
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

function versionBits(version: number): number {
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  return (version << 12) | rem;
}

function maskMatches(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

export interface QrMatrix {
  size: number;
  modules: Uint8Array; // row-major 0/1
}

export function encodeQrMatrix(text: string): QrMatrix | null {
  const bytes = new TextEncoder().encode(text);
  const spec = pickVersion(bytes.length);
  if (!spec) return null;
  const n = spec.size;
  const data = encodeDataCodewords(bytes, spec);
  const codewords = interleaveBlocks(data, spec);

  const isFunc = new Uint8Array(n * n);
  const base = new Uint8Array(n * n);
  const setFunc = (r: number, c: number, dark: boolean) => {
    if (r < 0 || r >= n || c < 0 || c >= n) return;
    isFunc[r * n + c] = 1;
    base[r * n + c] = dark ? 1 : 0;
  };

  // Finder patterns + separators
  const drawFinder = (tr: number, tc: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = tr + dr;
        const c = tc + dc;
        if (r < 0 || r >= n || c < 0 || c >= n) continue;
        const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
        setFunc(r, c, dist !== 2 && dist !== 4);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, n - 7);
  drawFinder(n - 7, 0);

  // Timing patterns
  for (let i = 0; i < n; i++) {
    if (!isFunc[6 * n + i]) setFunc(6, i, i % 2 === 0);
    if (!isFunc[i * n + 6]) setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  const centers = spec.align;
  for (let i = 0; i < centers.length; i++) {
    for (let j = 0; j < centers.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === centers.length - 1) || (i === centers.length - 1 && j === 0)) continue;
      const cr = centers[i];
      const cc = centers[j];
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          setFunc(cr + dr, cc + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
        }
      }
    }
  }

  // Reserve format info + dark module
  for (let i = 0; i <= 8; i++) {
    if (!isFunc[8 * n + i]) setFunc(8, i, false);
    if (!isFunc[i * n + 8]) setFunc(i, 8, false);
  }
  for (let i = 0; i < 8; i++) setFunc(8, n - 1 - i, false);
  for (let i = 0; i < 7; i++) setFunc(n - 1 - i, 8, false);
  setFunc(n - 8, 8, true);

  // Version info for Version >= 7
  if (spec.version >= 7) {
    const vb = versionBits(spec.version);
    for (let i = 0; i < 18; i++) {
      const bit = ((vb >>> i) & 1) === 1;
      const a = n - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  // Place data bits in zigzag columns
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let vert = 0; vert < n; vert++) {
      const r = upward ? n - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (isFunc[r * n + c]) continue;
        let dark = false;
        if (bitIdx < totalBits) {
          dark = ((codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) === 1;
          bitIdx++;
        }
        base[r * n + c] = dark ? 1 : 0;
      }
    }
  }

  // Evaluate masks 0..7 and pick lowest penalty
  let bestModules = base;
  let bestPenalty = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const cand = new Uint8Array(base);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!isFunc[r * n + c] && maskMatches(mask, r, c)) {
          cand[r * n + c] ^= 1;
        }
      }
    }
    // Write format bits
    const fb = formatBitsL(mask);
    for (let i = 0; i <= 5; i++) cand[8 * n + i] = (fb >>> (14 - i)) & 1;
    cand[8 * n + 7] = (fb >>> 8) & 1;
    cand[8 * n + 8] = (fb >>> 7) & 1;
    cand[7 * n + 8] = (fb >>> 6) & 1;
    for (let i = 0; i <= 5; i++) cand[(5 - i) * n + 8] = (fb >>> (5 - i)) & 1;
    for (let i = 0; i < 8; i++) cand[8 * n + (n - 1 - i)] = (fb >>> i) & 1;
    for (let i = 0; i < 7; i++) cand[(n - 7 + i) * n + 8] = (fb >>> (14 - i)) & 1;

    // Simple N1 + N4 balance penalty
    let penalty = 0;
    let darkCount = 0;
    for (let r = 0; r < n; r++) {
      let run = 1;
      darkCount += cand[r * n];
      for (let c = 1; c < n; c++) {
        darkCount += cand[r * n + c];
        if (cand[r * n + c] === cand[r * n + c - 1]) {
          run++;
          if (run === 5) penalty += 3;
          else if (run > 5) penalty += 1;
        } else {
          run = 1;
        }
      }
    }
    for (let c = 0; c < n; c++) {
      let run = 1;
      for (let r = 1; r < n; r++) {
        if (cand[r * n + c] === cand[(r - 1) * n + c]) {
          run++;
          if (run === 5) penalty += 3;
          else if (run > 5) penalty += 1;
        } else {
          run = 1;
        }
      }
    }
    const ratio = Math.abs((darkCount * 100) / (n * n) - 50);
    penalty += Math.floor(ratio / 5) * 10;
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestModules = cand;
    }
  }

  return { size: n, modules: bestModules };
}

export function qrSvgDataUri(text: string, quietZone = 4): string | null {
  const mat = encodeQrMatrix(text);
  if (!mat) return null;
  const total = mat.size + quietZone * 2;
  let path = "";
  for (let r = 0; r < mat.size; r++) {
    for (let c = 0; c < mat.size; c++) {
      if (mat.modules[r * mat.size + c]) {
        path += `M${c + quietZone},${r + quietZone}h1v1h-1z`;
      }
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#fff"/><path d="${path}" fill="#111"/></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
