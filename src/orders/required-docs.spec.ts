import { describe, expect, it } from 'vitest';
import { missingRequiredDocs, serviceKind } from './required-docs.js';

const PBM = 'LAYANAN PBM';
const RKBM = 'LAYANAN RKBM MUAT/BONGKAR/MUAT & BONGKAR';
const CUSTOMS = 'JASA PENGAWASAN KEPABEANAN & COO';
const FENDER = 'LAYANAN JASA FENDER & MOORING';
const url = '/uploads/x.pdf';

describe('serviceKind', () => {
  it('mengenali layanan dari nama master', () => {
    expect(serviceKind(PBM)).toBe('pbm');
    expect(serviceKind(RKBM)).toBe('rkbm');
    expect(serviceKind(CUSTOMS)).toBe('customs');
    expect(serviceKind(FENDER)).toBe('fender');
    expect(serviceKind('Jasa Lain')).toBe('other');
    expect(serviceKind(undefined)).toBe('other');
  });
});

describe('missingRequiredDocs', () => {
  it('PBM butuh SOF, Stowage Plan, Final DSR & No Damage Report', () => {
    expect(missingRequiredDocs(PBM, { siDocUrl: url })).toEqual([
      'Statement of Fact (SOF)',
      'Stowage Plan',
      'Final DSR (dokumen fisik)',
      'No Damage Report',
    ]);
    expect(
      missingRequiredDocs(PBM, {
        sofDocUrl: url,
        staleweightDocUrl: url,
        finalDsrDocUrl: url,
        noDamageDocUrl: '  ',
      }),
    ).toEqual(['No Damage Report']);
    expect(
      missingRequiredDocs(PBM, {
        sofDocUrl: url,
        staleweightDocUrl: url,
        finalDsrDocUrl: url,
        noDamageDocUrl: url,
      }),
    ).toEqual([]);
  });

  it('RKBM Muat/Bongkar cukup 1 SK RKBM; Muat & Bongkar butuh keduanya', () => {
    expect(missingRequiredDocs(RKBM, { rkbmType: 'Muat / Bongkar' })).toEqual([
      'SK RKBM (KSOP)',
    ]);
    expect(
      missingRequiredDocs(RKBM, {
        rkbmType: 'Muat / Bongkar',
        rkbmDocUrl: url,
      }),
    ).toEqual([]);
    expect(
      missingRequiredDocs(RKBM, {
        rkbmType: 'Muat & Bongkar',
        rkbmMuatDocUrl: url,
      }),
    ).toEqual(['SK RKBM Bongkar']);
  });

  it('Kepabeanan butuh PEB + NPE, plus COO bila order termasuk COO', () => {
    expect(missingRequiredDocs(CUSTOMS, { pebDocUrl: url })).toEqual([
      'NPE (Nota Pelayanan Ekspor)',
    ]);
    expect(
      missingRequiredDocs(CUSTOMS, { pebDocUrl: url, npeDocUrl: url }),
    ).toEqual([]);
    expect(
      missingRequiredDocs(CUSTOMS, {
        pebDocUrl: url,
        npeDocUrl: url,
        includeCoo: true,
      }),
    ).toEqual(['COO (Certificate of Origin)']);
  });

  it('Fender & Mooring cukup salah satu form lapangan', () => {
    expect(missingRequiredDocs(FENDER, {})).toHaveLength(1);
    expect(missingRequiredDocs(FENDER, { fenderDocUrl: url })).toEqual([]);
  });

  it('layanan lain tidak punya syarat dokumen', () => {
    expect(missingRequiredDocs('Jasa Lain', {})).toEqual([]);
  });
});
