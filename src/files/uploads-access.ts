import type { NextFunction, Request, RequestHandler, Response } from 'express';
import {
  FILES_COOKIE,
  type SessionAuthService,
} from '../auth/session-auth.service.js';

const LOGIN_REQUIRED =
  'Dokumen ini hanya bisa dibuka setelah login ke Armada Monitoring System.';

/**
 * Pemeriksa akses /uploads/*: berkas hanya disajikan bila cookie `armada_files`
 * milik sesi login yang masih aktif (sesi & status user dicek di database,
 * sama seperti API). Browser mengirim cookie ini otomatis untuk <iframe>,
 * <img>, dan link, jadi frontend tidak perlu diubah.
 *
 * @param frameOrigins origin frontend yang boleh menampilkan berkas di <iframe>
 */
export const uploadsAccess = (
  sessionAuth: SessionAuthService,
  frameOrigins: string[],
): RequestHandler => {
  // Frontend (ams.armada.co.id) beda origin dengan API, jadi X-Frame-Options
  // SAMEORIGIN dari helmet memblokir pratinjau PDF. Ganti dengan frame-ancestors.
  const frameAncestors = ["'self'", ...frameOrigins].join(' ');

  return (req: Request, res: Response, next: NextFunction) => {
    res.removeHeader('X-Frame-Options');
    res.setHeader(
      'Content-Security-Policy',
      `frame-ancestors ${frameAncestors}`,
    );

    const token = (req.cookies as Record<string, string> | undefined)?.[
      FILES_COOKIE
    ];
    sessionAuth.authenticate(token, 'files').then(
      () => {
        // Jangan disimpan proxy/cache bersama; browser wajib cek ulang setiap kali
        res.setHeader('Cache-Control', 'private, no-cache');
        next();
      },
      () => {
        res
          .status(401)
          .setHeader('Cache-Control', 'no-store')
          .type('text/plain; charset=utf-8')
          .send(LOGIN_REQUIRED);
      },
    );
  };
};
