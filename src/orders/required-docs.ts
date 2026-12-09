/**
 * Dokumen operasional yang WAJIB ada sebelum order boleh masuk tahap Finance
 * ("Siap Ditagihkan"). Daftarnya sama dengan blok "Dokumen Kesiapan Penagihan"
 * di modal Update Ops frontend. Ubah aturan cukup di file ini (+ tes spec-nya).
 */

export type ServiceKind = 'pbm' | 'rkbm' | 'customs' | 'fender' | 'other';

/** Jenis layanan dari nama layanan order (mis. "LAYANAN PBM", "JASA PENGAWASAN KEPABEANAN & COO") */
export const serviceKind = (
  service: string | null | undefined,
): ServiceKind => {
  const s = (service ?? '').toUpperCase();
  if (s.includes('KEPABEANAN') || s.includes('PPJK')) return 'customs';
  if (s.includes('FENDER') || s.includes('MOORING')) return 'fender';
  if (s.includes('RKBM')) return 'rkbm';
  if (s.includes('PBM')) return 'pbm';
  return 'other';
};

export interface DocRequirement {
  /** Nama dokumen untuk pesan ke user */
  label: string;
  /** Terpenuhi bila salah satu field URL ini terisi */
  anyOf: readonly string[];
}

const hasValue = (v: unknown) => typeof v === 'string' && v.trim() !== '';

export const requiredDocs = (
  service: string | null | undefined,
  data: Record<string, unknown>,
): DocRequirement[] => {
  switch (serviceKind(service)) {
    case 'pbm':
      return [
        { label: 'Statement of Fact (SOF)', anyOf: ['sofDocUrl'] },
        { label: 'Stowage Plan', anyOf: ['staleweightDocUrl'] },
        { label: 'Final DSR (dokumen fisik)', anyOf: ['finalDsrDocUrl'] },
        { label: 'No Damage Report', anyOf: ['noDamageDocUrl'] },
      ];
    case 'rkbm': {
      const type = typeof data.rkbmType === 'string' ? data.rkbmType : '';
      if (type === 'Muat & Bongkar') {
        return [
          { label: 'SK RKBM Muat', anyOf: ['rkbmMuatDocUrl'] },
          { label: 'SK RKBM Bongkar', anyOf: ['rkbmBongkarDocUrl'] },
        ];
      }
      return [
        {
          label: 'SK RKBM (KSOP)',
          anyOf: ['rkbmMuatDocUrl', 'rkbmBongkarDocUrl', 'rkbmDocUrl'],
        },
      ];
    }
    case 'customs':
      return [
        { label: 'PEB (Pemberitahuan Ekspor)', anyOf: ['pebDocUrl'] },
        { label: 'NPE (Nota Pelayanan Ekspor)', anyOf: ['npeDocUrl'] },
        ...(data.includeCoo === true
          ? [{ label: 'COO (Certificate of Origin)', anyOf: ['cooDocUrl'] }]
          : []),
      ];
    case 'fender':
      return [
        {
          label:
            'Form lapangan Fender & Mooring (Mooring Report / Mooring Job Order / Proof of Service Fender)',
          anyOf: [
            'mooringReportDocUrl',
            'mooringJobOrderDocUrl',
            'fenderDocUrl',
            'mooringDocUrl',
          ],
        },
      ];
    default:
      return [];
  }
};

/** Nama dokumen wajib yang belum diunggah (kosong = lengkap) */
export const missingRequiredDocs = (
  service: string | null | undefined,
  data: Record<string, unknown>,
): string[] =>
  requiredDocs(service, data)
    .filter((req) => !req.anyOf.some((key) => hasValue(data[key])))
    .map((req) => req.label);
