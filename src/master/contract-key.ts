/**
 * Kunci pencocokan tarif kontrak, sama dengan frontend (`getContractRateByCustomerAndService` di
 * gds-frontend/src/data/pricing-data.ts): Customer + Layanan + Lokasi + End Customer.
 *
 * Satu customer boleh punya beberapa kontrak untuk layanan & lokasi yang sama asalkan End Customer-nya
 * berbeda (mis. PT AMP • RKBM • Jetty CEP untuk End Customer PT KS dan PT MP). Dua kontrak AKTIF yang
 * kuncinya sama dan lokasinya bertumpuk membuat Job Sales memilih tarif secara acak, jadi ditolak.
 */

/** Layanan kosong pada data lama dianggap PBM (sama dengan frontend) */
const DEFAULT_SERVICE = 'LAYANAN PBM';
const GLOBAL_LOCATIONS = new Set(['semua lokasi', 'global', 'all']);

export interface ContractKeySource {
  customerName: string;
  service?: string | null;
  location?: string | null;
  data?: unknown;
}

const lower = (v: unknown) =>
  typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').toLowerCase() : '';

const field = (data: unknown, key: string): unknown =>
  typeof data === 'object' && data !== null
    ? (data as Record<string, unknown>)[key]
    : undefined;

/** End Customer kosong / placeholder = kontrak umum (berlaku untuk End Customer mana pun) */
export const endCustomerKey = (value: unknown): string => {
  const v = typeof value === 'string' ? value.trim() : '';
  if (
    !v ||
    v === '-' ||
    v === 'Pilih End Customer' ||
    v === 'Pilih End User' ||
    v.startsWith('— Tidak ditentukan')
  ) {
    return '';
  }
  return lower(v);
};

/** Lokasi yang dicakup kontrak: lokasi utama + `locationRates`. Kosong / "Semua Lokasi" = semua. */
export const contractLocations = (
  source: ContractKeySource,
): { all: boolean; names: Set<string> } => {
  const rows = field(source.data, 'locationRates');
  const names = [
    source.location,
    ...(Array.isArray(rows) ? rows.map((r) => field(r, 'location')) : []),
  ]
    .map(lower)
    .filter(Boolean);
  return {
    all: names.length === 0 || names.some((n) => GLOBAL_LOCATIONS.has(n)),
    names: new Set(names),
  };
};

/** Lokasi bertumpuk: sama persis, salah satu mencakup semua lokasi, atau nama satu memuat yang lain */
const locationsOverlap = (a: ContractKeySource, b: ContractKeySource) => {
  const la = contractLocations(a);
  const lb = contractLocations(b);
  if (la.all || lb.all) {
    return true;
  }
  return [...la.names].some((x) =>
    [...lb.names].some((y) => x === y || x.includes(y) || y.includes(x)),
  );
};

/** True bila dua kontrak akan bersaing untuk order yang sama di Job Sales */
export const contractsCollide = (
  a: ContractKeySource,
  b: ContractKeySource,
): boolean =>
  lower(a.customerName) === lower(b.customerName) &&
  lower(a.service || DEFAULT_SERVICE) === lower(b.service || DEFAULT_SERVICE) &&
  endCustomerKey(field(a.data, 'endCustomer')) ===
    endCustomerKey(field(b.data, 'endCustomer')) &&
  locationsOverlap(a, b);
