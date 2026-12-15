-- =====================================================================
-- Data pajak untuk ekspor faktur penjualan ke Coretax (XML impor Faktur Pajak Keluaran)
--
-- Customer: NPWP, NIK (bila tidak punya NPWP), NITKU, dan email.
-- Barang: kode barang Coretax (6 digit, kosong = 000000) dan kode satuan Coretax
--         (kosong = ditebak dari satuan barang).
--
-- Jalankan sekali di Supabase SQL Editor, setelah 010. Aman dijalankan ulang.
-- =====================================================================

alter table customer add column if not exists npwp  text;
alter table customer add column if not exists nik   text;
alter table customer add column if not exists nitku text;
alter table customer add column if not exists email text;

alter table barang add column if not exists kode_coretax   text;
alter table barang add column if not exists satuan_coretax text;

-- Kolom baru barang boleh diubah dari aplikasi (HPP tetap tidak).
grant update (kode_coretax, satuan_coretax) on barang to authenticated;
