import { endCustomerKey } from '../master/contract-key.js';
import { serviceKind } from './required-docs.js';

/**
 * Nilai jasa satu job = "Rincian Tagihan Jasa (Otomatis)" di modal Proses Invoice, tanpa PPN, PPh 23,
 * dan PNBP. Dipakai Analitik untuk job yang sudah selesai tetapi belum punya invoice.
 *
 * Rumusnya SAMA dengan frontend; kalau salah satu berubah, ubah juga yang lain:
 * - pencocokan kontrak & tier PBM: gds-frontend/src/data/pricing-data.ts
 * - RKBM, Kepabeanan, Fender & Mooring: features/billing/utils/invoice-calculation-utils.ts
 * - PBM: features/billing/hooks/useProcessInvoiceModal.ts
 */
type Json = Record<string, unknown>;

/** Isi `data` tarif kontrak + kolom customer, layanan, lokasi */
export type ContractRateData = Json & {
  customerName: string;
  service?: string | null;
  location?: string | null;
};

export interface JobFee {
  /** Rupiah */
  amount: number;
  /** False bila tarif dalam USD tetapi kurs order/kontrak belum ada (nilai belum bisa dihitung) */
  priced: boolean;
}

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const lower = (v: unknown) => text(v).toLowerCase();

/** Angka dari JSON; kosong, null, atau bukan angka = undefined */
const num = (v: unknown): number | undefined => {
  if (typeof v !== 'number' && (typeof v !== 'string' || !v.trim())) {
    return undefined;
  }
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

/** Angka pertama yang terisi dari beberapa field */
const firstNum = (...values: unknown[]): number | undefined => {
  for (const v of values) {
    const n = num(v);
    if (n !== undefined) return n;
  }
  return undefined;
};

// ---------------------------------------------------------------------------
// Pencocokan kontrak: Customer + Layanan + Lokasi + End Customer
// ---------------------------------------------------------------------------

const GLOBAL_LOCATIONS = new Set(['semua lokasi', 'global', 'all']);
const isFenderName = (service: unknown) =>
  text(service).includes('FENDER') || text(service).includes('MOORING');

const overlaps = (a: string, b: string) =>
  a !== '' && (a === b || a.includes(b) || b.includes(a));

const locationRows = (contract: ContractRateData): Json[] =>
  Array.isArray(contract.locationRates)
    ? (contract.locationRates as Json[])
    : [];

const matchesCustomer = (contract: ContractRateData, customer: string) => {
  const name = lower(contract.customerName);
  const id = lower(contract.customerId);
  return (
    name === customer ||
    (id !== '' && customer.includes(id)) ||
    name.includes(customer)
  );
};

const matchesLocation = (contract: ContractRateData, location: string) =>
  GLOBAL_LOCATIONS.has(lower(contract.location)) ||
  overlaps(lower(contract.location), location) ||
  locationRows(contract).some((r) => overlaps(lower(r.location), location));

/** Tarif per lokasi yang menggantikan tarif utama kontrak: [field kontrak, field baris lokasi] */
const LOCATION_FIELDS = [
  ...[
    'rkbmMuatPerTon',
    'rkbmMuatPerDoc',
    'rkbmMuatLumpsum',
    'rkbmBongkarPerTon',
    'rkbmBongkarPerDoc',
    'rkbmBongkarLumpsum',
    'pbmRatePerTon',
    'pbmRatePerDoc',
    'pbmRateLumpsum',
    'pbmCargoTiered',
    'kepabeananPerTon',
    'kepabeananFee',
    'kepabeananLumpsum',
    'cooPerTon',
    'cooFee',
    'cooLumpsum',
  ].map((key) => [key, key]),
  ['kepabeananPerDoc', 'kepabeananFee'],
  ['cooPerDoc', 'cooFee'],
] as [string, string][];

export const findContract = (
  contracts: readonly ContractRateData[],
  key: {
    customer: string;
    service: string;
    location?: string;
    endUser?: unknown;
  },
): ContractRateData | undefined => {
  const customer = lower(key.customer);
  if (!customer) return undefined;
  const location = lower(key.location);
  const anyLocation =
    !location || location === '-' || isFenderName(key.service);
  const candidates = contracts.filter(
    (c) =>
      c.status !== 'Nonaktif' &&
      matchesCustomer(c, customer) &&
      (c.service
        ? c.service === key.service
        : serviceKind(key.service) === 'pbm') &&
      (anyLocation || matchesLocation(c, location)),
  );
  // Kontrak End Customer yang dipilih dulu, lalu kontrak umum
  const end = endCustomerKey(key.endUser);
  const matched =
    (end && candidates.find((c) => endCustomerKey(c.endCustomer) === end)) ||
    candidates.find((c) => endCustomerKey(c.endCustomer) === '');
  if (!matched || !location || isFenderName(matched.service)) {
    return matched;
  }
  const row = locationRows(matched).find((r) =>
    overlaps(lower(r.location), location),
  );
  if (!row) return matched;
  return {
    ...matched,
    ...Object.fromEntries(
      LOCATION_FIELDS.map(([to, from]) => [to, row[from] ?? matched[to]]),
    ),
  };
};

// ---------------------------------------------------------------------------
// Rumus per layanan
// ---------------------------------------------------------------------------

/** Tarif PBM bertingkat (geared) menurut tonase dan jenis kegiatan */
const pbmTier = (contract: Json, activityType: unknown, tonnage: number) => {
  const tier = contract.pbmCargoTiered as Json | null | undefined;
  if (!tier?.enabled) return undefined;
  const threshold = num(tier.thresholdTon) ?? 0;
  const above = tonnage >= (threshold > 0 ? threshold : 30_000);
  const usd = activityType === 'Ekspor' || activityType === 'Impor';
  const rate = usd
    ? above
      ? tier.intlAboveOrEqualUsdPerTon
      : tier.intlBelowUsdPerTon
    : above
      ? tier.domestikAboveOrEqualIdrPerTon
      : tier.domestikBelowIdrPerTon;
  return { usd, rate: num(rate) ?? 0 };
};

const pbmFee = (
  order: Json,
  customer: string,
  contract: Json,
  tonnage: number,
): JobFee => {
  const spot = order.rateType === 'Spot';
  const tier = spot
    ? undefined
    : pbmTier(contract, order.activityType, tonnage);
  const inUsd = tier ? tier.usd : order.activityType === 'Ekspor';

  if (inUsd) {
    const kurs = num(order.kursFinal) || num(contract.usdExchangeRate) || 0;
    const usdRate = tier
      ? tier.rate
      : (num(order.pbmUsdRatePerTon) ??
          (contract.currency === 'USD'
            ? num(contract.pbmRatePerTon)
            : undefined) ??
          num(contract.pbmEksporUsdPerTon) ??
          0.75) ||
        0.75;
    if (kurs > 0) {
      return { amount: Math.round(tonnage * kurs * usdRate), priced: true };
    }
    // Modal invoice memakai kurs live di sini; angka Analitik tidak boleh berubah tiap dibuka
    if (tier || contract.currency === 'USD') {
      return { amount: 0, priced: false };
    }
  }

  const spotRate = spot
    ? num(order.spotRatePerTon) || num(order.customRatePerTon)
    : undefined;
  const isBup = customer.includes('PTB') || customer.includes('BUP');
  const ratePerTon =
    spotRate ||
    (tier && !tier.usd
      ? tier.rate
      : isBup
        ? num(contract.pbmRatePerTon) || 11_000
        : (firstNum(contract.pbmRatePerTon, order.ratePerTon) ?? 0));

  const unit = order.chargeUnit || contract.chargeUnit || '/MT';
  if (unit === '/Lumpsum') {
    const amount = firstNum(
      order.spotRateLumpsum,
      order.customRatePerTon,
      spot ? undefined : contract.pbmRateLumpsum,
    );
    return { amount: amount ?? ratePerTon, priced: true };
  }
  if (unit === '/Document') {
    const rate = firstNum(
      order.spotRatePerDoc,
      order.customRatePerTon,
      spot ? undefined : contract.pbmRatePerDoc,
    );
    return {
      amount: (rate ?? ratePerTon) * (num(order.spotDocQty) || 1),
      priced: true,
    };
  }
  return { amount: Math.round(tonnage * ratePerTon), priced: true };
};

const rkbmFee = (order: Json, contract: Json, tonnage: number): number => {
  const fixed = num(order.rkbmFee);
  if (
    fixed !== undefined &&
    !order.rkbmMuatChargeUnit &&
    !order.rkbmBongkarChargeUnit
  ) {
    return fixed;
  }
  const spot = order.rateType === 'Spot';
  const spotSingle = spot && order.rkbmType !== 'Muat & Bongkar';
  const lumpsum = num(order.spotRateLumpsum);
  const spotRates = {
    perTon: firstNum(order.spotRatePerTon, order.customRatePerTon),
    perDoc: num(order.spotRatePerDoc),
    lumpsum: lumpsum ? lumpsum * (num(order.spotLumpsumQty) || 1) : undefined,
  };
  const spotAmount = num(order.spotRateAmount);
  const hasDetail = [
    order.rkbmMuatPerTon,
    order.rkbmMuatFee,
    order.rkbmMuatLumpsum,
    order.rkbmBongkarPerTon,
    order.rkbmBongkarFee,
    order.rkbmBongkarLumpsum,
    spotRates.perTon,
    spotRates.perDoc,
    spotRates.lumpsum,
  ].some((v) => num(v));
  if (spotSingle && spotAmount && !hasDetail) {
    return spotAmount;
  }
  const bySpot = (v?: number) => (spotSingle ? v : undefined);
  const byContract = (...v: unknown[]) => (spot ? undefined : firstNum(...v));
  const bongkarOnly = order.rkbmType === 'Bongkar';

  const muat = () => {
    const unit = order.rkbmMuatChargeUnit || order.chargeUnit || '/Document';
    if (unit === '/MT') {
      const rate =
        num(order.rkbmMuatPerTon) ??
        bySpot(spotRates.perTon) ??
        byContract(contract.rkbmMuatPerTon) ??
        250;
      return Math.round(tonnage * rate);
    }
    if (unit === '/Lumpsum') {
      return (
        num(order.rkbmMuatLumpsum) ??
        bySpot(spotRates.lumpsum) ??
        byContract(contract.rkbmMuatLumpsum) ??
        15_000_000
      );
    }
    const rate =
      firstNum(order.rkbmMuatFee, order.rkbmMuatPerDoc) ??
      bySpot(spotRates.perDoc) ??
      byContract(
        contract.rkbmMuatPerDoc,
        order.polJettyType === 'Public'
          ? contract.rkbmMuatPublicFee
          : contract.rkbmMuatPrivateFee,
      ) ??
      350_000;
    const qty =
      firstNum(
        order.rkbmMuatDocQty,
        bongkarOnly ? undefined : order.spotDocQty,
      ) ?? 1;
    return Math.round(rate * qty);
  };

  const bongkar = () => {
    const unit = order.rkbmBongkarChargeUnit || order.chargeUnit || '/Document';
    if (unit === '/MT') {
      const rate =
        num(order.rkbmBongkarPerTon) ??
        bySpot(spotRates.perTon) ??
        byContract(contract.rkbmBongkarPerTon) ??
        50;
      return Math.round(tonnage * rate);
    }
    if (unit === '/Lumpsum') {
      return (
        num(order.rkbmBongkarLumpsum) ??
        bySpot(spotRates.lumpsum) ??
        byContract(contract.rkbmBongkarLumpsum) ??
        15_000_000
      );
    }
    const rate =
      firstNum(order.rkbmBongkarFee, order.rkbmBongkarPerDoc) ??
      bySpot(spotRates.perDoc) ??
      byContract(contract.rkbmBongkarPerDoc, contract.rkbmBongkarFee) ??
      500_000;
    const qty =
      firstNum(
        order.rkbmBongkarDocQty,
        bongkarOnly ? order.spotDocQty : undefined,
      ) ?? 1;
    return Math.round(rate * qty);
  };

  if (bongkarOnly) return bongkar();
  return order.rkbmType === 'Muat & Bongkar' ? muat() + bongkar() : muat();
};

const customsFee = (order: Json, contract: Json, tonnage: number): number => {
  const spot = order.rateType === 'Spot';
  const docQty = Math.max(1, num(order.spotDocQty) || 1);
  const lumpsumQty = Math.max(1, num(order.spotLumpsumQty) || 1);
  /** Lumpsum kontrak dihitung sekali; lumpsum Spot dikali jumlahnya */
  const qtyOf = (unit: unknown) =>
    unit === '/MT'
      ? tonnage
      : unit === '/Lumpsum'
        ? spot
          ? lumpsumQty
          : 1
        : docQty;

  const unit = order.chargeUnit || contract.chargeUnit || '/Document';
  const rateFor = () => {
    if (unit === '/MT') {
      return spot
        ? firstNum(order.spotRatePerTon, order.kepabeananFee)
        : num(contract.kepabeananPerTon);
    }
    if (unit === '/Lumpsum') {
      return spot
        ? firstNum(
            order.spotRateLumpsum,
            order.kepabeananFee,
            order.spotRateAmount,
          )
        : num(contract.kepabeananLumpsum);
    }
    return spot
      ? firstNum(
          order.spotRatePerDoc,
          order.kepabeananFee,
          order.spotRateAmount,
        )
      : firstNum(contract.kepabeananPerDoc, contract.kepabeananFee);
  };
  const customs = Math.round((rateFor() ?? 0) * qtyOf(unit));
  if (!order.includeCoo) return customs;

  const cooUnit =
    order.chargeUnit ||
    contract.cooChargeUnit ||
    contract.chargeUnit ||
    '/Document';
  const cooRate = spot
    ? num(order.cooFee)
    : cooUnit === '/MT'
      ? num(contract.cooPerTon)
      : cooUnit === '/Lumpsum'
        ? num(contract.cooLumpsum)
        : firstNum(contract.cooPerDoc, contract.cooFee);
  return customs + Math.round((cooRate ?? 0) * qtyOf(cooUnit));
};

const fenderMooringFee = (
  order: Json,
  contract: Json,
  zadin: Json,
  tonnage: number,
): number => {
  const unit = order.chargeUnit || contract.chargeUnit;
  // Angka kecil (<= 5.000) adalah tarif per MT, selebihnya nominal jadi
  const valueOf = (key: string, fallback: number) => {
    const fee = firstNum(order[key], contract[key], zadin[key]) ?? fallback;
    return fee > 0 && fee <= 5_000 && tonnage > 0 && unit !== '/Lumpsum'
      ? Math.round(tonnage * fee)
      : fee;
  };
  const fender =
    order.fenderMooringType === 'Mooring' ? 0 : valueOf('fenderFee', 500);
  const mooring =
    order.fenderMooringType === 'Fender' ? 0 : valueOf('mooringFee', 400);
  if (
    order.fenderMooringType === 'Fender' ||
    order.fenderMooringType === 'Mooring' ||
    fender > 0 ||
    mooring > 0
  ) {
    return fender + mooring;
  }
  return valueOf('fenderMooringFee', 900);
};

export const jobServiceFee = (
  order: { customer: string; service: string; data: Json },
  contracts: readonly ContractRateData[],
): JobFee => {
  const { customer, service, data } = order;
  const kind = serviceKind(service);
  const tonnage = num(data.finalDsr) || num(data.estimatedTonnage) || 0;
  const pol = text(data.pol);
  const contract: Json =
    findContract(contracts, {
      customer,
      service,
      location:
        kind === 'fender'
          ? undefined
          : text(data.kegiatanLokasi) || (pol !== '-' ? pol : ''),
      endUser: data.endUser,
    }) ?? {};
  switch (kind) {
    case 'pbm':
      return pbmFee(data, customer, contract, tonnage);
    case 'rkbm':
      return { amount: rkbmFee(data, contract, tonnage), priced: true };
    case 'customs':
      return { amount: customsFee(data, contract, tonnage), priced: true };
    case 'fender': {
      const zadin: Json =
        findContract(contracts, {
          customer: 'PT ZADIN',
          service,
          endUser: data.endUser,
        }) ?? {};
      return {
        amount: fenderMooringFee(data, contract, zadin, tonnage),
        priced: true,
      };
    }
    default:
      return { amount: 0, priced: true };
  }
};
