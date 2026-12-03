import {
  contractLocations,
  contractsCollide,
  endCustomerKey,
} from './contract-key.js';

const RKBM = 'LAYANAN RKBM MUAT/BONGKAR/MUAT & BONGKAR';

/** Data nyata master: PT AMP punya 2 kontrak RKBM Jetty CEP dengan End Customer berbeda */
const amp = (endCustomer: string, location = 'Jetty CEP', extra = {}) => ({
  customerName: 'PT AMP',
  service: RKBM,
  location,
  data: {
    endCustomer,
    locationRates: [{ location, rkbmMuatPerTon: 250 }],
    ...extra,
  },
});

describe('contract-key', () => {
  it('End Customer kosong / placeholder = kontrak umum', () => {
    for (const v of ['', '  ', '-', 'Pilih End Customer', 'Pilih End User']) {
      expect(endCustomerKey(v)).toBe('');
    }
    expect(endCustomerKey('— Tidak ditentukan (umum)')).toBe('');
    expect(endCustomerKey(undefined)).toBe('');
    expect(endCustomerKey('  PT  KS ')).toBe('pt ks');
  });

  it('satu customer boleh punya kontrak layanan & lokasi sama untuk End Customer berbeda', () => {
    expect(contractsCollide(amp('PT KS'), amp('PT MP'))).toBe(false);
    // Kontrak umum (tanpa End Customer) juga boleh berdampingan dengan kontrak End Customer tertentu
    expect(contractsCollide(amp(''), amp('PT KS'))).toBe(false);
  });

  it('kunci sama + lokasi bertumpuk = bertabrakan (huruf besar/kecil & spasi diabaikan)', () => {
    expect(
      contractsCollide(amp('PT KS'), {
        ...amp('pt  ks'),
        customerName: ' pt amp ',
      }),
    ).toBe(true);
    expect(contractsCollide(amp(''), amp('Pilih End Customer'))).toBe(true);
  });

  it('lokasi tidak bertumpuk = boleh; "Semua Lokasi" / tanpa lokasi bertumpuk dengan semua', () => {
    expect(contractsCollide(amp('PT KS'), amp('PT KS', 'Muara Berau'))).toBe(
      false,
    );
    expect(contractsCollide(amp('PT KS'), amp('PT KS', 'Semua Lokasi'))).toBe(
      true,
    );
    const noLocation = {
      customerName: 'PT AMP',
      service: RKBM,
      location: null,
      data: { endCustomer: 'PT KS' },
    };
    expect(contractsCollide(amp('PT KS'), noLocation)).toBe(true);
    // Lokasi tambahan di locationRates ikut dihitung
    const multi = amp('PT KS', 'Muara Berau', {
      locationRates: [{ location: 'Muara Berau' }, { location: 'Jetty CEP' }],
    });
    expect(contractsCollide(amp('PT KS'), multi)).toBe(true);
  });

  it('layanan berbeda tidak bertabrakan; layanan kosong dianggap PBM', () => {
    expect(
      contractsCollide(amp('PT KS'), {
        ...amp('PT KS'),
        service: 'JASA PENGAWASAN KEPABEANAN & COO',
      }),
    ).toBe(false);
    expect(
      contractsCollide(
        { ...amp('PT KS'), service: null },
        { ...amp('PT KS'), service: 'LAYANAN PBM' },
      ),
    ).toBe(true);
  });

  it('daftar lokasi kontrak', () => {
    expect(contractLocations(amp('PT KS'))).toEqual({
      all: false,
      names: new Set(['jetty cep']),
    });
  });
});
