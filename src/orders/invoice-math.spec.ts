import {
  calculateInvoice,
  invoiceNoKey,
  orderStatusFromInvoices,
  subtotalMismatch,
} from './invoice-math.js';

describe('invoice-math', () => {
  it('sama persis dengan invoice asli 040/29062026/PTB/GSB (PBM ekspor)', () => {
    const t = calculateInvoice({
      items: [
        {
          itemCode: '1001',
          description: 'Jasa Bongkar Muat',
          qty: 56500,
          unitPrice: 0.75 * 17962,
        },
      ],
      includePph23: true,
    });
    expect(t.subtotal.toNumber()).toBe(761139750);
    expect(t.ppnAmount.toNumber()).toBe(83725372); // 83.725.372,5 dibulatkan ke bawah
    expect(t.pph23Amount.toNumber()).toBe(15222795);
    expect(t.totalJasa.toNumber()).toBe(829642327);
  });

  it('sama persis dengan invoice asli 025/29062026/ZMA/GSB (fender)', () => {
    const t = calculateInvoice({
      items: [
        {
          itemCode: '1003',
          description: 'Jasa Fender',
          qty: 56500,
          unitPrice: 500,
        },
      ],
      includePph23: true,
    });
    expect(
      [t.subtotal, t.ppnAmount, t.pph23Amount, t.totalJasa].map((d) =>
        d.toNumber(),
      ),
    ).toEqual([28250000, 3107500, 565000, 30792500]);
  });

  it('memakai subtotal bila tanpa baris item, PNBP masuk grand total', () => {
    const t = calculateInvoice({ subtotal: 1000000, pnbpAmount: 250000 });
    expect(t.ppnAmount.toNumber()).toBe(110000);
    expect(t.pph23Amount.toNumber()).toBe(0);
    expect(t.totalJasa.toNumber()).toBe(1110000);
    expect(t.grandTotal.toNumber()).toBe(1360000);
  });

  it('diskon mengurangi dasar pajak', () => {
    const t = calculateInvoice({
      subtotal: 1000000,
      discount: 100000,
      includePph23: true,
    });
    expect(t.ppnAmount.toNumber()).toBe(99000);
    expect(t.pph23Amount.toNumber()).toBe(18000);
    expect(t.totalJasa.toNumber()).toBe(981000);
  });

  it('kunci nomor invoice tidak membedakan huruf & spasi', () => {
    expect(invoiceNoKey('  040/29062026/PTB/GSB ')).toBe(
      invoiceNoKey('040/29062026/ptb/gsb'),
    );
  });

  it('status order mengikuti semua invoice aktif', () => {
    expect(
      orderStatusFromInvoices('Siap Ditagihkan', ['Terkirim', 'Lunas']),
    ).toBe('Terkirim');
    expect(orderStatusFromInvoices('Terkirim', ['Diterima', 'Lunas'])).toBe(
      'Diterima',
    );
    expect(
      orderStatusFromInvoices('Terkirim', ['Lunas', 'Lunas', 'Batal']),
    ).toBe('Lunas');
    expect(orderStatusFromInvoices('Terkirim', ['Batal'])).toBe(
      'Siap Ditagihkan',
    );
    expect(orderStatusFromInvoices('Siap Ditagihkan', [])).toBe(
      'Siap Ditagihkan',
    );
  });

  it('menolak items + subtotal yang berbeda (nominal dibagi), toleransi pembulatan Rp 1', () => {
    const items = [
      {
        description: 'Jasa Pengawasan Kepabeanan',
        qty: 2,
        unitPrice: 12_000_000,
      },
    ];
    const totals = calculateInvoice({ items });
    expect(subtotalMismatch(totals, 24_000_000)).toBe(false);
    expect(subtotalMismatch(totals, 24_000_000.6)).toBe(false);
    expect(subtotalMismatch(totals, 12_000_000)).toBe(true);
    expect(subtotalMismatch(totals, undefined)).toBe(false);
    expect(
      subtotalMismatch(calculateInvoice({ subtotal: 5 }), 12_000_000),
    ).toBe(false);
  });
});
