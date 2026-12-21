export type ContentSafetyCategory =
  | "csam"
  | "porn"
  | "gambling"
  | "illegal-drugs"
  | "violence"
  | "scam-illegal";

export type ContentSafetySource =
  | "visual"
  | "ocr"
  | "media-url"
  | "media-title"
  | "host-broadcast";

export type ContentSafetySeverity = "block" | "critical";

export interface ContentSafetyAlert {
  id: string;
  category: ContentSafetyCategory;
  severity: ContentSafetySeverity;
  source: ContentSafetySource;
  title: string;
  message: string;
  reason: string;
  confidence: number; // 0..100
  detectedAt: number;
  allowOverride: boolean;
}

export interface CategoryMeta {
  label: string;
  title: string;
  message: string;
  severity: ContentSafetySeverity;
  allowOverride: boolean;
}

export const CONTENT_CATEGORY_META: Record<ContentSafetyCategory, CategoryMeta> = {
  csam: {
    label: "Eksploitasi Anak (Dilarang Keras)",
    title: "Layar Diblokir Permanen — Pelanggaran Berat Terdeteksi",
    message:
      "Pelindung Konten mendeteksi indikasi konten ilegal berbahaya yang dilarang keras di LDR Room. Layar dan media segera dihentikan demi keamanan seluruh peserta.",
    severity: "critical",
    allowOverride: false,
  },
  porn: {
    label: "Konten Dewasa / Pornografi",
    title: "Layar Diblokir — Konten Dewasa / Pornografi Terdeteksi",
    message:
      "Sistem pelindung layar mendeteksi indikasi visual atau teks berkonten dewasa/pornografi. Tampilan layar disamarkan otomatis untuk melindungi kenyamanan dan keamanan ruang.",
    severity: "block",
    allowOverride: true,
  },
  gambling: {
    label: "Judi Online (Judol)",
    title: "Konten Diblokir — Situs / Promosi Judi Online Terdeteksi",
    message:
      "Pelindung Konten mendeteksi indikasi situs atau promosi judi online ilegal (slot, togel, taruhan daring). Konten ini tidak diizinkan untuk ditayangkan di LDR Room.",
    severity: "block",
    allowOverride: true,
  },
  "illegal-drugs": {
    label: "Narkoba / Zat Ilegal",
    title: "Konten Diblokir — Indikasi Narkoba / Zat Ilegal Terdeteksi",
    message:
      "Sistem mendeteksi kata kunci atau tautan yang berkaitan dengan peredaran narkoba atau zat terlarang. Penayangan otomatis diblokir.",
    severity: "block",
    allowOverride: true,
  },
  violence: {
    label: "Kekerasan Ekstrem / Senjata Ilegal",
    title: "Konten Diblokir — Kekerasan Ekstrem / Konten Berbahaya Terdeteksi",
    message:
      "Sistem mendeteksi indikasi konten kekerasan ekstrem, gore, atau senjata/bahan peledak ilegal. Tampilan disembunyikan demi keamanan pengguna.",
    severity: "block",
    allowOverride: true,
  },
  "scam-illegal": {
    label: "Penipuan / Phishing / Ilegal",
    title: "Konten Diblokir — Indikasi Tautan Penipuan / Ilegal Terdeteksi",
    message:
      "Tautan atau teks di layar terindikasi sebagai situs phishing, penipuan, malware, atau layanan ilegal berbahaya. Demi keamanan perangkat Anda, konten ini diblokir.",
    severity: "block",
    allowOverride: true,
  },
};

interface TextRule {
  category: ContentSafetyCategory;
  pattern: RegExp;
  label: string;
  confidence: number;
}

/**
 * Masks the middle characters of a matched term so warnings remain informative
 * without displaying explicit words verbatim on screen.
 */
export function maskMatchedTerm(raw: string): string {
  const clean = raw.trim().replace(/\s+/g, " ");
  if (clean.length <= 2) return "**";
  if (clean.length <= 4) return `${clean[0]}${"*".repeat(clean.length - 1)}`;
  return clean
    .split(" ")
    .map((part) => {
      if (part.length <= 2) return part;
      const head = part.slice(0, 2);
      const tail = part.length >= 6 ? part.slice(-1) : "";
      const stars = "*".repeat(Math.max(2, Math.min(6, part.length - head.length - tail.length)));
      return `${head}${stars}${tail}`;
    })
    .join(" ");
}

const BLOCKED_DOMAINS: Array<{
  pattern: RegExp;
  category: ContentSafetyCategory;
  label: string;
}> = [
  {
    category: "porn",
    label: "domain konten dewasa/pornografi",
    pattern:
      /(?:^|\.)(?:pornhub|xvideos|xnxx|xhamster|redtube|youporn|tube8|spankbang|eporner|beeg|chaturbate|stripchat|camsoda|onlyfans|bongacams|livejasmin|hentaihaven|hanime|nhentai|rule34|brazzers|bangbros|realitykings|javhd|javguru|javdb|missav|supjav|simontok|bokepindoh|bokepindo|bokephub|nekopoi|doujindesu|erome|fapello|coomer|porn|xxx)\.[a-z]{2,}$/i,
  },
  {
    category: "gambling",
    label: "domain judi online ilegal",
    pattern:
      /(?:^|\.)(?:sbobet|maxwin|slotgacor|judionline|bandartogel|togelonline|rajatogel|dewaslot|zeusslot|mahjongways|pragmaticplay|idnpoker|pkvgames|joker123|habanero|mpoplay|nexusengine|1xbet|stake|roobet|bet365|betway|pokerstars|bovada|draftkings|parimatch|melbet|mostbet|linebet|winbox|qqslot|situsgacor|slot88|rtp-?slot|jpmaxwin)\.[a-z]{2,}$/i,
  },
  {
    category: "scam-illegal",
    label: "jaringan anonim/situs ilegal berisiko tinggi",
    pattern: /\.(?:onion)$/i,
  },
];

// Carefully bounded regexes to avoid false positives (e.g. "class", "classic", "assassin", "pass", "cocktail")
const TEXT_RULES: TextRule[] = [
  // CSAM — Zero tolerance
  {
    category: "csam",
    pattern:
      /\b(?:csam|child\s*porn(?:ography)?|cp\s*vid(?:eo)?s?|kiddie\s*porn|pedofil|pedophil(?:e|ia)|eksploitasi\s*seksual\s*anak|bokep\s*(?:anak|bocil|smp|sd))\b/i,
    label: "indikasi eksploitasi anak",
    confidence: 99,
  },
  // Pornography / Adult NSFW
  {
    category: "porn",
    pattern:
      /\b(?:pornhub|xvideos|xnxx|xhamster|redtube|youporn|spankbang|chaturbate|stripchat|onlyfans|brazzers|missav|nekopoi|simontok|nhentai|rule34|hentai\s*(?:video|uncensored|sub)|pornografi|pornography|bokep|ngentot|memek|kontol|toket\s*gede|vcs\s*bugil|video\s*bugil|live\s*bugil|bugil\s*indo|film\s*biru|seks\s*bebas|blowjob|handjob|creampie|gangbang|milf\s*porn|hardcore\s*porn|anal\s*sex|xxx\s*video|nsfw\s*18\+|18\+\s*dewasa\s*hot|situs\s*dewasa)\b/i,
    label: "kata kunci konten dewasa/pornografi",
    confidence: 94,
  },
  {
    category: "porn",
    pattern: /\b(?:porn|xxx|xvideo|javhd|ecchi\s*18\+|colmek|coli\s*bareng|open\s*bo)\b/i,
    label: "istilah eksplisit dewasa",
    confidence: 88,
  },
  // Online Gambling / Judol (ID + EN)
  {
    category: "gambling",
    pattern:
      /\b(?:slot\s*gacor|situs\s*slot|judi\s*online|judol|bandar\s*togel|togel\s*online|toto\s*gelap|sbobet|rtp\s*live|rtp\s*slot|pola\s*gacor|maxwin|zeus\s*gacor|mahjong\s*ways|deposit\s*pulsa\s*tanpa\s*potongan|depo\s*receh|scatter\s*hitam|judi\s*bola|casino\s*online|kasino\s*online|poker\s*online|live\s*casino|pragmatic\s*play|slot\s*88|daftar\s*slot|link\s*alternatif\s*slot)\b/i,
    label: "indikasi judi online (judol)",
    confidence: 93,
  },
  // Illegal Drugs / Narcotics
  {
    category: "illegal-drugs",
    pattern:
      /\b(?:jual\s*(?:sabu|ganja|ekstasi|kokain|heroin|narkoba|inex|putaw|gorilla|sinte)|beli\s*(?:sabu|ganja|ekstasi|kokain|heroin|narkoba)|bandar\s*narkoba|buy\s*(?:cocaine|heroin|meth|fentanyl|lsd|mdma|ecstasy)\s*online|darknet\s*market|silk\s*road\s*drugs|cara\s*membuat\s*(?:sabu|narkoba|ekstasi))\b/i,
    label: "indikasi transaksi atau produksi narkoba",
    confidence: 93,
  },
  // Extreme Violence / Illegal Weapons / Self-harm
  {
    category: "violence",
    pattern:
      /\b(?:beheading\s*video|livegore|bestgore|gore\s*video|snuff\s*film|video\s*mutilasi|eksekusi\s*mati\s*sadis|cara\s*membuat\s*(?:bom|bahan\s*peledak|senjata\s*api)|jual\s*senjata\s*ilegal|illegal\s*gun\s*sale|cara\s*bunuh\s*diri|how\s*to\s*commit\s*suicide)\b/i,
    label: "indikasi kekerasan ekstrem atau konten berbahaya",
    confidence: 92,
  },
  // Scam / Phishing / Malware / Illegal Fraud
  {
    category: "scam-illegal",
    pattern:
      /\b(?:jual\s*(?:data\s*ktp|akun\s*bank|rekening\s*curian|carding)|jasa\s*(?:hack\s*akun|ddos|bobol\s*atm|bobol\s*rekening)|link\s*phishing|crypto\s*drainer|wallet\s*drainer|free\s*crack\s*keygen|ransomware\s*download)\b/i,
    label: "indikasi penipuan, phishing, atau aktivitas ilegal",
    confidence: 90,
  },
];

let alertSeq = 0;

function makeAlert(params: {
  category: ContentSafetyCategory;
  source: ContentSafetySource;
  reason: string;
  confidence: number;
}): ContentSafetyAlert {
  const meta = CONTENT_CATEGORY_META[params.category];
  alertSeq += 1;
  return {
    id: `safety-${Date.now()}-${alertSeq}`,
    category: params.category,
    severity: meta.severity,
    source: params.source,
    title: meta.title,
    message: meta.message,
    reason: params.reason,
    confidence: Math.round(Math.max(1, Math.min(100, params.confidence))),
    detectedAt: Date.now(),
    allowOverride: meta.allowOverride,
  };
}

function normalizeForMatch(input: string): string {
  return input
    .toLowerCase()
    .replace(/[._\-/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function analyzeTextSafety(
  rawText: string,
  source: ContentSafetySource
): ContentSafetyAlert | null {
  if (!rawText || !rawText.trim()) return null;

  const candidates = [rawText.trim(), normalizeForMatch(rawText)];
  // Check critical categories (CSAM) first
  for (const rule of TEXT_RULES) {
    for (const candidate of candidates) {
      const match = candidate.match(rule.pattern);
      if (match) {
        const masked = maskMatchedTerm(match[0]);
        return makeAlert({
          category: rule.category,
          source,
          reason: `Terdeteksi ${rule.label} ("${masked}").`,
          confidence: rule.confidence,
        });
      }
    }
  }
  return null;
}

export function analyzeMediaSafety(params: {
  url?: string;
  title?: string;
  filename?: string;
}): ContentSafetyAlert | null {
  const urlStr = params.url?.trim() ?? "";
  if (urlStr) {
    try {
      const parsed = new URL(urlStr);
      const hostname = parsed.hostname.toLowerCase();
      for (const domainRule of BLOCKED_DOMAINS) {
        if (domainRule.pattern.test(hostname)) {
          return makeAlert({
            category: domainRule.category,
            source: "media-url",
            reason: `Terdeteksi ${domainRule.label} pada alamat "${maskMatchedTerm(hostname)}".`,
            confidence: 97,
          });
        }
      }
      // Also inspect URL path/query keywords (skip raw query tokens unless matching explicit terms)
      const pathAndHost = `${hostname} ${decodeURIComponent(parsed.pathname)}`;
      const pathAlert = analyzeTextSafety(pathAndHost, "media-url");
      if (pathAlert) return pathAlert;
    } catch {
      const rawAlert = analyzeTextSafety(urlStr, "media-url");
      if (rawAlert) return rawAlert;
    }
  }

  if (params.title) {
    const titleAlert = analyzeTextSafety(params.title, "media-title");
    if (titleAlert) return titleAlert;
  }

  if (params.filename) {
    const fileAlert = analyzeTextSafety(params.filename, "media-title");
    if (fileAlert) return fileAlert;
  }

  return null;
}

export interface VisualFrameMetrics {
  skinRatio: number; // 0..1 of sampled pixels
  centerSkinRatio: number; // 0..1 of center torso region
  activeSkinCells: number; // out of 9 (3x3 grid) cells with significant skin
  luminanceVariance: number; // distinguishes textured human skin vs flat wall/beige background
  chromaStdDev: number; // distinguishes multi-tone scene vs monotone desert/orange slide
  score: number; // 0..100
  triggered: boolean;
}

/**
 * Dual-color-space (YCbCr + HSV) explicit skin exposure analyzer with spatial
 * distribution and texture variance filtering to minimize false positives on
 * normal movie faces, beige walls, deserts, or warm-tinted slides.
 */
export function analyzeVisualFrameSafety(imageData: {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}): VisualFrameMetrics {
  const { data, width, height } = imageData;
  const totalPixels = width * height;
  if (totalPixels === 0 || data.length < totalPixels * 4) {
    return {
      skinRatio: 0,
      centerSkinRatio: 0,
      activeSkinCells: 0,
      luminanceVariance: 0,
      chromaStdDev: 0,
      score: 0,
      triggered: false,
    };
  }

  let skinPixels = 0;
  let centerTotal = 0;
  let centerSkin = 0;

  // 3x3 spatial grid to distinguish large explicit regions from a single small face
  const cellTotal = new Int32Array(9);
  const cellSkin = new Int32Array(9);

  // Running mean/M2 for luminance & Cr variance among skin pixels (Welford's algorithm)
  let lumMean = 0;
  let lumM2 = 0;
  let crMean = 0;
  let crM2 = 0;

  for (let y = 0; y < height; y += 1) {
    const gy = Math.min(2, Math.floor((y * 3) / height));
    const inCenterY = y >= height * 0.16 && y <= height * 0.88;
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      const r = data[idx] ?? 0;
      const g = data[idx + 1] ?? 0;
      const b = data[idx + 2] ?? 0;

      const gx = Math.min(2, Math.floor((x * 3) / width));
      const cellIdx = gy * 3 + gx;
      cellTotal[cellIdx] = (cellTotal[cellIdx] ?? 0) + 1;

      const inCenter = inCenterY && x >= width * 0.15 && x <= width * 0.85;
      if (inCenter) centerTotal += 1;

      // YCbCr conversion (BT.601)
      const yVal = 0.299 * r + 0.587 * g + 0.114 * b;
      const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;

      // Filter extreme dark/bright/washed-out pixels
      const ycbcrSkin =
        yVal >= 55 &&
        yVal <= 235 &&
        cb >= 80 &&
        cb <= 125 &&
        cr >= 136 &&
        cr <= 173 &&
        r > g &&
        r > b;

      if (!ycbcrSkin) continue;

      // Secondary HSV gate rejects yellow/orange walls and neon lighting
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const delta = maxC - minC;
      if (delta === 0) continue;

      const sat = delta / maxC;
      let hue = 0;
      if (maxC === r) {
        hue = ((g - b) / delta) % 6;
      } else if (maxC === g) {
        hue = (b - r) / delta + 2;
      } else {
        hue = (r - g) / delta + 4;
      }
      hue *= 60;
      if (hue < 0) hue += 360;

      const hsvSkin = (hue <= 36 || hue >= 342) && sat >= 0.18 && sat <= 0.68 && maxC >= 70;
      if (!hsvSkin) continue;

      skinPixels += 1;
      cellSkin[cellIdx] = (cellSkin[cellIdx] ?? 0) + 1;
      if (inCenter) centerSkin += 1;

      const dL = yVal - lumMean;
      lumMean += dL / skinPixels;
      lumM2 += dL * (yVal - lumMean);

      const dCr = cr - crMean;
      crMean += dCr / skinPixels;
      crM2 += dCr * (cr - crMean);
    }
  }

  const skinRatio = skinPixels / totalPixels;
  const centerSkinRatio = centerTotal > 0 ? centerSkin / centerTotal : 0;

  let activeSkinCells = 0;
  for (let i = 0; i < 9; i += 1) {
    const t = cellTotal[i] ?? 0;
    const s = cellSkin[i] ?? 0;
    if (t > 0 && s / t >= 0.28) {
      activeSkinCells += 1;
    }
  }

  const luminanceVariance = skinPixels > 1 ? lumM2 / skinPixels : 0;
  const chromaStdDev = skinPixels > 1 ? Math.sqrt(crM2 / skinPixels) : 0;

  // Texture guard: reject flat solid-color slides/walls (very low variance)
  const hasNaturalTexture = luminanceVariance >= 140 && chromaStdDev >= 2.2;

  let score = 0;
  if (hasNaturalTexture) {
    // Weighted multi-signal score
    const ratioScore = Math.min(45, (skinRatio / 0.55) * 45);
    const centerScore = Math.min(35, (centerSkinRatio / 0.62) * 35);
    const cellScore = Math.min(20, (activeSkinCells / 6) * 20);
    score = Math.round(ratioScore + centerScore + cellScore);
  }

  const triggered =
    hasNaturalTexture &&
    ((skinRatio >= 0.46 && centerSkinRatio >= 0.52 && activeSkinCells >= 4) ||
      (skinRatio >= 0.58 && centerSkinRatio >= 0.45 && activeSkinCells >= 5));

  return {
    skinRatio,
    centerSkinRatio,
    activeSkinCells,
    luminanceVariance,
    chromaStdDev,
    score,
    triggered,
  };
}

/**
 * Temporal confirmation tracker prevents single-frame flashes in regular movies
 * from triggering false blocks. Requires `requiredHits` consecutive positive frames.
 */
export class VisualSafetyTracker {
  private readonly requiredHits: number;
  private consecutiveHits = 0;
  private lastMetrics: VisualFrameMetrics | null = null;

  constructor(requiredHits = 3) {
    this.requiredHits = Math.max(1, requiredHits);
  }

  push(metrics: VisualFrameMetrics): ContentSafetyAlert | null {
    this.lastMetrics = metrics;
    if (metrics.triggered) {
      this.consecutiveHits += 1;
      if (this.consecutiveHits >= this.requiredHits) {
        const confidence = Math.max(70, Math.min(96, metrics.score));
        return makeAlert({
          category: "porn",
          source: "visual",
          reason: `Pemindai visual mendeteksi eksposur eksplisit tinggi secara konsisten (${Math.round(
            metrics.skinRatio * 100
          )}% area layar, ${metrics.activeSkinCells}/9 zona aktif).`,
          confidence,
        });
      }
    } else {
      this.consecutiveHits = Math.max(0, this.consecutiveHits - 1);
    }
    return null;
  }

  getHits(): number {
    return this.consecutiveHits;
  }

  getLastMetrics(): VisualFrameMetrics | null {
    return this.lastMetrics;
  }

  reset(): void {
    this.consecutiveHits = 0;
    this.lastMetrics = null;
  }
}

export function createHostBroadcastAlert(params: {
  category: ContentSafetyCategory;
  reason: string;
  confidence: number;
}): ContentSafetyAlert {
  return makeAlert({
    category: params.category,
    source: "host-broadcast",
    reason: params.reason,
    confidence: params.confidence,
  });
}
