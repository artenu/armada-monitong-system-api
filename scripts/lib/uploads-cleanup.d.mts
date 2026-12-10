// Tipe untuk uploads-cleanup.mjs (dipakai uploads-cleanup.spec.ts)
export interface UploadFileInfo {
  name: string;
  size: number;
  mtimeMs: number;
}

export declare const SKIP_TABLES: Set<string>;
export declare function collectRefs(
  text: string,
  into?: Set<string>,
): Set<string>;
export declare function classify(
  files: UploadFileInfo[],
  refs: Set<string>,
  options: { now: number; minAgeDays: number },
): {
  orphans: UploadFileInfo[];
  tooNew: UploadFileInfo[];
  unknownNames: UploadFileInfo[];
  referenced: number;
};
export declare function looksSuspicious(
  orphanCount: number,
  totalCount: number,
): boolean;
export declare function listUploads(uploadDir: string): UploadFileInfo[];
export declare function databaseRefs(
  connectionString: string,
): Promise<{ refs: Set<string>; scanned: string[] }>;
export declare function moveToTrash(
  uploadDir: string,
  trashRunDir: string,
  names: string[],
): void;
export declare function purgeTrash(
  trashDir: string,
  retentionDays: number,
  now: number,
): string[];
