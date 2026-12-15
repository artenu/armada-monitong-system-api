import { Prisma } from '../generated/prisma/client.js';

const D = Prisma.Decimal;
type Decimal = Prisma.Decimal;

export interface InvoiceLineInput {
  itemCode?: string;
  description: string;
  qty: number;
  unit?: string;
  unitPrice: number;
}

export interface InvoiceMathInput {
  /** Baris item. Bila kosong, `subtotal` dipakai sebagai satu baris. */
  items?: InvoiceLineInput[];
  subtotal?: number;
  discount?: number;
  /** Persen PPN, default 11 */
  ppnRate?: number;
  pnbpAmount?: number;
}

export interface InvoiceLine {
  itemCode?: string;
  description: string;
  qty: Decimal;
  unit?: string;
  unitPrice: Decimal;
  amount: Decimal;
}

export interface InvoiceTotals {
  lines: InvoiceLine[];
  subtotal: Decimal;
  discount: Decimal;
  ppnRate: Decimal;
  ppnAmount: Decimal;
  totalJasa: Decimal;
  pnbpAmount: Decimal;
  grandTotal: Decimal;
}

const rupiah = (v: Decimal) => v.toDecimalPlaces(2, D.ROUND_HALF_UP);
/** Pajak dibulatkan ke bawah ke rupiah penuh, sesuai invoice GSB (83.725.372,5 -> 83.725.372) */
const taxOf = (base: Decimal, percent: Decimal) =>
  base.mul(percent).div(100).toDecimalPlaces(0, D.ROUND_DOWN);

/**
 * Hitung invoice: total jasa = subtotal - diskon + PPN.
 * PPh 23 tidak dihitung lagi (keputusan user 15 Des 2026); invoice lama tetap menyimpan potongannya.
 * Contoh 56.500 MT x Rp 13.471,5 = 761.139.750 -> PPN 83.725.372, total 844.865.122.
 */
export const calculateInvoice = (input: InvoiceMathInput): InvoiceTotals => {
  const lines: InvoiceLine[] = (input.items ?? []).map((item) => {
    const qty = new D(item.qty);
    const unitPrice = new D(item.unitPrice);
    return {
      itemCode: item.itemCode,
      description: item.description,
      qty,
      unit: item.unit,
      unitPrice,
      amount: rupiah(qty.mul(unitPrice)),
    };
  });
  const subtotal =
    lines.length > 0
      ? lines.reduce((sum, l) => sum.add(l.amount), new D(0))
      : rupiah(new D(input.subtotal ?? 0));
  const discount = rupiah(new D(input.discount ?? 0));
  const dpp = subtotal.sub(discount);
  const ppnRate = new D(input.ppnRate ?? 11);
  const ppnAmount = taxOf(dpp, ppnRate);
  const totalJasa = dpp.add(ppnAmount);
  const pnbpAmount = rupiah(new D(input.pnbpAmount ?? 0));
  return {
    lines,
    subtotal,
    discount,
    ppnRate,
    ppnAmount,
    totalJasa,
    pnbpAmount,
    grandTotal: totalJasa.add(pnbpAmount),
  };
};

/** Selisih pembulatan yang masih diterima antara subtotal kiriman dan jumlah item (rupiah) */
export const SUBTOTAL_TOLERANCE = 1;

/**
 * True bila klien mengirim `items` DAN `subtotal` yang nilainya berbeda (mis. invoice
 * dengan nominal dibagi ke beberapa pihak tetapi items masih nominal penuh). Server
 * memakai items, jadi kiriman seperti ini ditolak agar tidak menagih nominal yang salah.
 */
export const subtotalMismatch = (
  totals: Pick<InvoiceTotals, 'lines' | 'subtotal'>,
  declaredSubtotal: number | undefined,
): boolean =>
  totals.lines.length > 0 &&
  declaredSubtotal !== undefined &&
  totals.subtotal.sub(declaredSubtotal).abs().greaterThan(SUBTOTAL_TOLERANCE);

/** Kunci keunikan nomor invoice: tanpa spasi di ujung & tanpa beda huruf besar/kecil */
export const invoiceNoKey = (invoiceNo: string) =>
  invoiceNo.trim().replace(/\s+/g, ' ').toLowerCase();

export const INVOICE_STATUSES = [
  'Terkirim',
  'Diterima',
  'Lunas',
  'Batal',
] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

/**
 * Status order mengikuti invoice-invoice aktifnya (yang tidak dibatalkan):
 * semua Lunas -> Lunas; semua Diterima/Lunas -> Diterima; selain itu Terkirim.
 * Tanpa invoice aktif, order kembali ke "Siap Ditagihkan" (bila sebelumnya sudah ditagih).
 */
export const orderStatusFromInvoices = (
  current: string,
  statuses: readonly string[],
): string => {
  const active = statuses.filter((s) => s !== 'Batal');
  if (active.length === 0) {
    return ['Terkirim', 'Diterima', 'Lunas'].includes(current)
      ? 'Siap Ditagihkan'
      : current;
  }
  if (active.every((s) => s === 'Lunas')) return 'Lunas';
  if (active.every((s) => s === 'Diterima' || s === 'Lunas')) return 'Diterima';
  return 'Terkirim';
};
