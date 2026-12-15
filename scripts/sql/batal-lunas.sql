-- Batalkan status Lunas pada SATU invoice yang tidak sengaja dilunaskan.
-- Invoice kembali ke Diterima (bila pernah ditandai diterima) atau Terkirim; order dan ringkasannya ikut.
-- Nominal, nomor, dan dokumen invoice tidak berubah. Tercatat di audit_logs.
--
-- Cara pakai (pgAdmin > Query Tool, database produksi):
--   1. Backup database dulu.
--   2. Ganti GANTI_NOMOR_JOB dan GANTI_NOMOR_INVOICE di bawah (biarkan tanda kutipnya).
--   3. Jalankan seluruh berkas. Kalau ada yang tidak cocok, muncul error dan tidak ada data yang berubah.
DO $$
DECLARE
  v_job     text := 'GANTI_NOMOR_JOB';      -- contoh: JOB-2026-001
  v_invoice text := 'GANTI_NOMOR_INVOICE';  -- nomor invoice persis seperti di aplikasi
  o      orders%ROWTYPE;
  i      invoices%ROWTYPE;
  v_new  text;
  v_ord  text;
  v_recv date;
BEGIN
  SELECT * INTO o FROM orders WHERE order_no = trim(v_job) AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Job % tidak ditemukan.', v_job;
  END IF;
  SELECT * INTO i FROM invoices
    WHERE order_id = o.id AND lower(trim(invoice_no)) = lower(trim(v_invoice)) AND status <> 'Batal'
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice % tidak ditemukan di job %.', v_invoice, v_job;
  END IF;
  IF i.status <> 'Lunas' THEN
    RAISE EXCEPTION 'Invoice % berstatus %, bukan Lunas. Tidak ada yang diubah.', i.invoice_no, i.status;
  END IF;

  v_new := CASE WHEN i.received_date IS NULL THEN 'Terkirim' ELSE 'Diterima' END;
  UPDATE invoices
    SET status = v_new, payment_date = NULL, payment_notes = NULL, updated_at = now()
    WHERE id = i.id;

  -- Status order mengikuti semua invoice aktifnya, sama dengan aturan di aplikasi
  SELECT CASE WHEN bool_or(status = 'Terkirim') THEN 'Terkirim' ELSE 'Diterima' END, max(received_date)
    INTO v_ord, v_recv
    FROM invoices WHERE order_id = o.id AND status <> 'Batal';

  UPDATE orders SET
    status = v_ord,
    updated_at = now(),
    data = (data - 'paymentNotes') || jsonb_build_object(
      'paymentDate', NULL,
      'receivedDate', CASE WHEN v_ord = 'Diterima' THEN to_char(v_recv, 'YYYY-MM-DD') END,
      'invoices', (
        SELECT coalesce(jsonb_agg(
          CASE WHEN e.value->>'id' = i.id::text
            THEN e.value || jsonb_build_object('status', v_new) ELSE e.value END
          ORDER BY e.ordinality), '[]'::jsonb)
        FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(data->'invoices') = 'array' THEN data->'invoices' ELSE '[]'::jsonb END
        ) WITH ORDINALITY AS e(value, ordinality))
    )
    WHERE id = o.id;

  INSERT INTO audit_logs (user_name, action, entity, entity_id, detail)
  VALUES ('Koreksi database', 'invoice.payment_reverted', 'invoice', i.id::text, jsonb_build_object(
    'invoiceNo', i.invoice_no, 'orderNo', o.order_no, 'from', 'Lunas', 'to', v_new,
    'paymentDate', i.payment_date, 'paymentNotes', i.payment_notes));

  RAISE NOTICE 'Berhasil: invoice % kembali ke %, job % kembali ke %.', i.invoice_no, v_new, o.order_no, v_ord;
END $$;
