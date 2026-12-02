import type { ThrottlerGetTrackerFunction } from '@nestjs/throttler';

/**
 * Batas request endpoint auth (per jendela 1 menit).
 *
 * Seluruh staf kantor biasanya keluar lewat SATU IP publik (NAT), jadi batas per IP
 * dibuat longgar, sedangkan percobaan password dibatasi per kombinasi IP + email
 * (mencegah tebak password satu akun tanpa memblokir rekan kerja lain).
 */
export const THROTTLE_TTL_MS = 60_000;
/** Login ke satu email dari satu IP */
export const LOGIN_LIMIT_PER_ACCOUNT = 10;
/** Semua login dari satu IP (mis. seluruh kantor) */
export const LOGIN_LIMIT_PER_IP = 60;
/** Pemulihan sesi: dipanggil setiap halaman dibuka / di-refresh oleh semua user */
export const REFRESH_LIMIT_PER_IP = 300;

/** Nama throttler tambahan (selain "default" yang melacak per IP) */
export const ACCOUNT_THROTTLER = 'account';

/** Pelacak login per IP + email (huruf kecil, tanpa spasi) */
export const loginAccountTracker: ThrottlerGetTrackerFunction = (req) => {
  const body = req.body as { email?: unknown } | undefined;
  const email =
    typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  return `${String(req.ip)}|${email}`;
};
