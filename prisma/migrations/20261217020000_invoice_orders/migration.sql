-- Satu invoice bisa menagih beberapa order (invoice gabungan RKBM/Kepabeanan, keputusan Finance 17 Des 2026)
CREATE TABLE "invoice_orders" (
    "invoice_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "jasa_amount" DECIMAL(18,2) NOT NULL,
    "ppn_amount" DECIMAL(18,2) NOT NULL,
    "pnbp_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "grand_total" DECIMAL(18,2) NOT NULL,
    "data" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "invoice_orders_pkey" PRIMARY KEY ("invoice_id","order_id")
);

CREATE INDEX "invoice_orders_order_id_idx" ON "invoice_orders"("order_id");

ALTER TABLE "invoice_orders" ADD CONSTRAINT "invoice_orders_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "invoice_orders" ADD CONSTRAINT "invoice_orders_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Invoice yang sudah ada = satu order; bagian order = seluruh invoice
INSERT INTO "invoice_orders" ("invoice_id", "order_id", "position", "jasa_amount", "ppn_amount", "pnbp_amount", "grand_total", "data")
SELECT "id", "order_id", 0, "subtotal" - "discount", "ppn_amount", "pnbp_amount", "grand_total",
       jsonb_strip_nulls(jsonb_build_object(
         'pnbpBarangAmount', "data"->'pnbpBarangAmount',
         'pnbpPengawasanAmount', "data"->'pnbpPengawasanAmount',
         'pnbpJasaPbmAmount', "data"->'pnbpJasaPbmAmount',
         'pnbpAlatBeratAmount', "data"->'pnbpAlatBeratAmount',
         'pnbpDetail', "data"->'pnbpDetail'
       ))
FROM "invoices";
