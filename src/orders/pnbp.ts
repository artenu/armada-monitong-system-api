/**
 * PNBP (reimbursement kas negara) dihitung otomatis dari Master Data -> Tarif PNBP Pelabuhan
 * (keputusan PO 3 Des 2026). Tarif kontrak tidak lagi mengatur PNBP.
 *
 * - Hanya layanan PBM dan RKBM.
 * - PBM  : barang (Ekspor/Impor vs Domestik) + jasa PBM, per MT
 *          + Jasa Alat Berat = harga sewa alat berat tier sesuai tonase x 20%, hanya di pelabuhan
 *            yang punya tabel tier di Master (8 Des 2026: Muara Jawa, surat 002/GSB-MAM/VI/2025).
 *            Tanpa tabel = tanpa baris alat berat. PNBP Pengawasan Bongkar Muat per MT tidak dipakai
 *            lagi (keputusan user 8 Des 2026).
 * - RKBM : 2 reimbursement (rumus user 5 Des 2026), tanpa pengawasan:
 *          Jasa Barang Muatan = tonase x Rp 350 (Lokal) / Rp 700 (Ekspor/Impor), tetap, tidak dari Master;
 *          Jasa PBM Muatan    = tonase x tarif jasa PBM Master (Muara Berau 62,31 = 6.231 x 1%),
 *          sesuai invoice asli INV AMP PNBP 29 Jul 2026 (7.500 MT -> 2.625.000 + 467.325).
 *          Tarif dari kolom Master `rkbmPbmPerTon` (kosong = sama dengan `pbmPerTon`); 21 Des 2026:
 *          Muara Berau PBM 58,94 tetapi RKBM tetap 62,31.
 * - PBM  : baris bertarif 0 di Master tidak ditampilkan (Muara Berau: barang 0 = hanya Jasa PBM).
 * - Gratis (RKBM saja): jetty private (dipilih di order, atau jetty milik End User) dan customer
 *          BUP (PTB). PBM selalu membayar PNBP karena selalu ada Mother Vessel (keputusan 21 Des 2026).
 * - Lokasi: POD -> POL -> Lokasi Kegiatan; lokasi pertama yang terdaftar di Master PNBP dipakai.
 */
import { Prisma } from '../generated/prisma/client.js';
import { serviceKind } from './required-docs.js';

const D = Prisma.Decimal;

/** Isi satu tarif PNBP aktif (kolom `portName` + `data` di tabel pnbp_port_rates) */
export interface PnbpRate {
  portName: string;
  barangEksporPerTon?: number;
  barangDomestikPerTon?: number;
  pbmPerTon?: number;
  /** RKBM: tarif PNBP Jasa PBM Muatan; kosong = `pbmPerTon` */
  rkbmPbmPerTon?: number;
  /** PBM saja: harga sewa alat berat per rentang tonase, dasar PNBP Jasa Alat Berat */
  alatBeratTiers?: AlatBeratTier[];
  /** Persentase dari harga sewa; default 20 */
  alatBeratPercent?: number;
}

/** Satu baris tabel harga sewa alat berat (mis. 10.000-29.999 MT = Rp 154.500.000) */
export interface AlatBeratTier {
  minTon: number;
  maxTon?: number;
  hargaSewa: number;
}

/** PNBP Jasa Alat Berat = harga sewa tier x 20% (keputusan user 8 Des 2026) */
export const DEFAULT_ALAT_BERAT_PERCENT = 20;

/** Customer master, untuk mengenali jetty milik End User */
export interface PnbpCustomer {
  kode: string;
  nama: string;
  namaLengkap?: string;
}

export interface PnbpInput {
  service: string;
  activityType?: string;
  tonnage: number;
  pod?: string;
  pol?: string;
  kegiatanLokasi?: string;
  customer?: string;
  endUser?: string;
  polJettyType?: string;
  shipmentType?: string;
}

export type PnbpLineKey = 'barang' | 'jasaPbm' | 'alatBerat';

export interface PnbpLine {
  key: PnbpLineKey;
  label: string;
  ratePerTon: number;
  tonnage: number;
  amount: number;
  /** Keterangan tarif untuk baris non per-MT (alat berat), menggantikan "@ Rp x/MT" di tampilan */
  rateLabel?: string;
}

export interface PnbpQuote {
  /** false untuk layanan tanpa PNBP (Kepabeanan, Fender & Mooring) */
  applicable: boolean;
  free: boolean;
  freeReason?: 'Jetty Private' | 'BUP (PTB)';
  /** Jetty yang membuat PNBP gratis (bila freeReason = Jetty Private) */
  freeJetty?: string;
  /** false = lokasi order belum terdaftar di Master PNBP (total Rp 0) */
  hasMasterRate: boolean;
  /** Lokasi yang dipakai menghitung (nama sesuai Master PNBP bila cocok) */
  portName: string;
  activity: 'Ekspor/Impor' | 'Domestik';
  tonnage: number;
  lines: PnbpLine[];
  total: number;
}

/** RKBM: tarif Jasa Barang Muatan per MT, tetap (rumus user 5 Des 2026) */
export const RKBM_BARANG_PER_TON = {
  Domestik: 350,
  'Ekspor/Impor': 700,
} as const;

const norm = (v: string | undefined) =>
  (v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const escapeRe = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const LEGAL_PREFIXES = new Set(['PT', 'CV', 'TBK', 'PERSERO', 'UD', 'FA']);
const words = (text?: string) =>
  (text ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w && !LEGAL_PREFIXES.has(w));

const locationCandidates = (input: PnbpInput) =>
  [input.pod, input.pol, input.kegiatanLokasi]
    .map((v) => (v ?? '').trim())
    .filter((v) => v && v !== '-');

/**
 * Cari tarif untuk satu lokasi: nama sama persis (tanpa beda huruf besar/kecil), atau nama tarif
 * muncul utuh sebagai kata di lokasi order ("Jetty ADP (Kutai Lama)" -> "Jetty ADP").
 * Tidak sebaliknya: lokasi "Muara" tidak cocok dengan tarif "Muara Berau".
 */
export const findPnbpRate = (
  location: string,
  rates: readonly PnbpRate[],
): PnbpRate | undefined => {
  const loc = norm(location);
  if (!loc) return undefined;
  const exact = rates.find((r) => norm(r.portName) === loc);
  if (exact) return exact;
  return rates
    .filter((r) => {
      const port = norm(r.portName);
      return (
        port.length > 0 &&
        new RegExp(`(^|[^a-z0-9])${escapeRe(port)}($|[^a-z0-9])`).test(loc)
      );
    })
    .sort((a, b) => norm(b.portName).length - norm(a.portName).length)[0];
};

/**
 * Pemilik Jetty Private yang dikenali otomatis (keputusan user 7 Des 2026: fokus dua ini dulu).
 * Sama dengan PRIVATE_JETTY_OWNERS di form order frontend.
 */
export const PRIVATE_JETTY_OWNERS: ReadonlyArray<{
  code: string;
  customerKeywords: readonly string[];
}> = [
  {
    code: 'CEP',
    customerKeywords: ['CEP', 'CRISTIAN EKA PRATAMA', 'CAHAYA ENERGI'],
  },
  { code: 'ADP', customerKeywords: ['ADP', 'ALFARA DELTA PERSADA', 'ALFARA'] },
];

/** End User -> pemilik jetty terdaftar (lewat kode customer, atau kata kunci di nama/nama lengkap) */
const privateJettyOwnerOf = (
  endUser: string | undefined,
  customers: readonly PnbpCustomer[],
) => {
  const raw = (endUser ?? '').trim();
  if (!raw) return undefined;
  const key = raw.toLowerCase();
  const match = customers.find(
    (c) =>
      c.nama.trim().toLowerCase() === key ||
      c.kode.trim().toLowerCase() === key ||
      c.namaLengkap?.trim().toLowerCase() === key,
  );
  const kode = match?.kode.trim().toUpperCase();
  const sources = [raw, match?.kode, match?.nama, match?.namaLengkap]
    .map((src) => words(src).join(' '))
    .filter(Boolean);
  return PRIVATE_JETTY_OWNERS.find(
    (owner) =>
      kode === owner.code ||
      sources.some((src) =>
        owner.customerKeywords.some((kw) =>
          new RegExp(`(^| )${escapeRe(kw)}( |$)`).test(src),
        ),
      ),
  );
};

/**
 * Jetty milik End User = PNBP gratis. Hanya dua pasangan (7 Des 2026), sama dengan form order frontend:
 * End User CEP <-> Jetty CEP, End User ADP <-> Jetty ADP. Lokasi harus mengandung "Jetty"
 * (bukan "Public"/"Umum") dan kode pemilik sebagai kata utuh ("Jetty ADP (Kutai Lama)" cocok).
 * Jetty lain (BET, Kedap Sayaq, "PLTU Paiton Energy Private Jetty", ...) tidak otomatis private;
 * Sales tetap bisa memilih Private manual.
 * RKBM hanya melihat POD (keputusan 5 Des 2026): POL Jetty CEP dengan POD PLTU Paiton tetap berbayar.
 * Layanan lain (PBM): POL, POD, lalu Lokasi Kegiatan.
 */
export const privateJettyOf = (
  input: PnbpInput,
  customers: readonly PnbpCustomer[],
): string | undefined => {
  const owner = privateJettyOwnerOf(input.endUser, customers);
  if (!owner) return undefined;
  for (const port of jettyCandidates(input)) {
    const name = (port ?? '').trim();
    const upper = name.toUpperCase();
    if (!name || upper.includes('PUBLIC') || upper.includes('UMUM')) continue;
    if (!upper.includes('JETTY')) continue;
    if (words(name).includes(owner.code)) return name;
  }
  return undefined;
};

/** Lokasi yang dicek untuk Jetty Private: RKBM hanya POD, layanan lain POL -> POD -> Lokasi Kegiatan */
const jettyCandidates = (input: PnbpInput) =>
  serviceKind(input.service) === 'rkbm'
    ? [input.pod]
    : [input.pol, input.pod, input.kegiatanLokasi];

const isBup = (customer?: string) => /\bPTB\b/i.test(customer ?? '');

const amountOf = (tonnage: number, rate: number) =>
  new D(tonnage).mul(rate).toDecimalPlaces(0, D.ROUND_HALF_UP).toNumber();

/**
 * Tier alat berat untuk tonase order: tier terakhir yang minTon-nya <= tonase.
 * Di luar tabel memakai tier terdekat (keputusan user 8 Des 2026): di bawah tier pertama ikut
 * tier pertama, di atas tier terakhir ikut tier terakhir. Tonase 0 = belum ada, tidak dihitung.
 */
export const alatBeratTierFor = (
  tonnage: number,
  tiers: readonly AlatBeratTier[] | undefined,
): AlatBeratTier | undefined => {
  if (!(tonnage > 0)) return undefined;
  const valid = (tiers ?? [])
    .filter(
      (t) =>
        Number.isFinite(t.minTon) &&
        t.minTon >= 0 &&
        Number.isFinite(t.hargaSewa) &&
        t.hargaSewa > 0,
    )
    .sort((a, b) => a.minTon - b.minTon);
  if (valid.length === 0) return undefined;
  return valid.filter((t) => t.minTon <= tonnage).at(-1) ?? valid[0];
};

const idNum = (v: number) => v.toLocaleString('id-ID');

export const quotePnbp = (
  input: PnbpInput,
  rates: readonly PnbpRate[],
  customers: readonly PnbpCustomer[] = [],
): PnbpQuote => {
  const kind = serviceKind(input.service);
  const tonnage =
    Number.isFinite(input.tonnage) && input.tonnage > 0 ? input.tonnage : 0;
  const intl = /^(ekspor|impor)/i.test((input.activityType ?? '').trim());
  const candidates = locationCandidates(input);
  const base: PnbpQuote = {
    applicable: kind === 'pbm' || kind === 'rkbm',
    free: false,
    hasMasterRate: false,
    portName: candidates[0] ?? '-',
    activity: intl ? 'Ekspor/Impor' : 'Domestik',
    tonnage,
    lines: [],
    total: 0,
  };
  if (!base.applicable) return base;

  // PBM tidak pernah gratis (keputusan 21 Des 2026)
  const privateJetty =
    kind !== 'rkbm'
      ? undefined
      : input.polJettyType === 'Private'
        ? (jettyCandidates(input)[0] ?? '').trim() || 'Jetty Private'
        : privateJettyOf(input, customers);
  if (privateJetty) {
    return {
      ...base,
      free: true,
      freeReason: 'Jetty Private',
      freeJetty: privateJetty,
      hasMasterRate: true,
    };
  }
  if (kind === 'rkbm' && isBup(input.customer)) {
    return {
      ...base,
      free: true,
      freeReason: 'BUP (PTB)',
      hasMasterRate: true,
    };
  }

  const found = candidates
    .map((location) => findPnbpRate(location, rates))
    .find((r): r is PnbpRate => r !== undefined);
  if (!found) return base;

  const barangFull =
    (intl ? found.barangEksporPerTon : found.barangDomestikPerTon) ?? 0;
  const pbmRate = found.pbmPerTon ?? 0;
  const lines: PnbpLine[] = [];
  if (kind === 'rkbm') {
    const rkbmPbmRate = found.rkbmPbmPerTon ?? pbmRate;
    const barangRate = RKBM_BARANG_PER_TON[base.activity];
    lines.push(
      {
        key: 'barang',
        label: `PNBP Jasa Barang Muatan (${base.activity})`,
        ratePerTon: barangRate,
        tonnage,
        amount: amountOf(tonnage, barangRate),
      },
      {
        key: 'jasaPbm',
        label: 'PNBP Jasa PBM Muatan',
        ratePerTon: rkbmPbmRate,
        tonnage,
        amount: amountOf(tonnage, rkbmPbmRate),
      },
    );
  } else {
    if (barangFull > 0) {
      lines.push({
        key: 'barang',
        label: `PNBP Barang (${base.activity})`,
        ratePerTon: barangFull,
        tonnage,
        amount: amountOf(tonnage, barangFull),
      });
    }
    if (pbmRate > 0) {
      lines.push({
        key: 'jasaPbm',
        label: 'PNBP Jasa PBM',
        ratePerTon: pbmRate,
        tonnage,
        amount: amountOf(tonnage, pbmRate),
      });
    }
    const tier = alatBeratTierFor(tonnage, found.alatBeratTiers);
    if (tier) {
      const percent = found.alatBeratPercent ?? DEFAULT_ALAT_BERAT_PERCENT;
      const range =
        tier.maxTon !== undefined
          ? `${idNum(tier.minTon)}–${idNum(tier.maxTon)} MT`
          : `>= ${idNum(tier.minTon)} MT`;
      lines.push({
        key: 'alatBerat',
        label: 'PNBP Jasa Alat Berat',
        ratePerTon: 0,
        tonnage,
        amount: new D(tier.hargaSewa)
          .mul(percent)
          .div(100)
          .toDecimalPlaces(0, D.ROUND_HALF_UP)
          .toNumber(),
        rateLabel: `${idNum(percent)}% × Rp ${idNum(tier.hargaSewa)}, muatan ${range}`,
      });
    }
  }
  return {
    ...base,
    hasMasterRate: true,
    portName: found.portName,
    lines,
    total: lines.reduce((s, l) => s + l.amount, 0),
  };
};

/** Nominal per komponen, untuk field lama di order/invoice (pnbpBarangAmount, ...) */
export const pnbpFields = (quote: PnbpQuote | undefined) => {
  const of = (key: PnbpLineKey) =>
    quote?.lines.find((l) => l.key === key)?.amount ?? 0;
  return {
    pnbpBarangAmount: of('barang'),
    // Pengawasan per MT tidak dipungut lagi (8 Des 2026); field tetap ada untuk invoice lama
    pnbpPengawasanAmount: 0,
    pnbpJasaPbmAmount: of('jasaPbm'),
    pnbpAlatBeratAmount: of('alatBerat'),
    totalPnbpReimbursement: quote?.total ?? 0,
  };
};
