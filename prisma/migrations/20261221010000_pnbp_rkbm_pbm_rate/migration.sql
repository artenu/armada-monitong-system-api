-- Tarif PNBP Jasa PBM Muatan khusus RKBM (keputusan 21 Des 2026).
-- PBM Muara Berau memakai pbmPerTon 58,94; RKBM Muara Berau tetap 62,31 (= invoice INV AMP PNBP).
-- Pelabuhan lain: disamakan dengan tarif PBM-nya sekarang, jadi angka RKBM tidak berubah.
-- Hanya mengisi kolom yang belum ada; tarif yang sudah diisi lewat Master tidak ditimpa.
UPDATE "pnbp_port_rates"
SET "data" = jsonb_set("data"::jsonb, '{rkbmPbmPerTon}', to_jsonb(62.31::numeric)),
    "updated_at" = NOW()
WHERE lower(trim("port_name")) = 'muara berau'
  AND NOT ("data"::jsonb ? 'rkbmPbmPerTon');

UPDATE "pnbp_port_rates"
SET "data" = jsonb_set("data"::jsonb, '{rkbmPbmPerTon}', "data"::jsonb -> 'pbmPerTon'),
    "updated_at" = NOW()
WHERE lower(trim("port_name")) <> 'muara berau'
  AND jsonb_typeof("data"::jsonb -> 'pbmPerTon') = 'number'
  AND NOT ("data"::jsonb ? 'rkbmPbmPerTon');
