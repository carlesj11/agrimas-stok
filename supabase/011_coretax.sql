-- =====================================================================
-- Data pajak untuk ekspor faktur penjualan ke Coretax (XML impor Faktur Pajak Keluaran)
--
-- Customer: NPWP, NIK (bila tidak punya NPWP), NITKU, dan email.
-- Faktur penjualan: kode transaksi, keterangan tambahan, cap fasilitas, dokumen pendukung.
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

-- Faktur penjualan: kode transaksi Coretax dipilih saat input.
--   kode_transaksi : 01 s.d. 10
--   ket_tambahan   : kode keterangan tambahan (TD.005xx), untuk kode 07 dan 08
--   cap_fasilitas  : kode cap fasilitas (TD.011xx), untuk kode 07 dan 08
--   dok_pendukung  : dokumen pendukung (untuk kode 08 otomatis 0)
alter table faktur_penjualan add column if not exists kode_transaksi text;
alter table faktur_penjualan add column if not exists ket_tambahan   text;
alter table faktur_penjualan add column if not exists cap_fasilitas  text;
alter table faktur_penjualan add column if not exists dok_pendukung  text;

-- Simpan faktur penjualan beserta data pajaknya dalam satu transaksi.
create or replace function simpan_faktur_penjualan_pajak(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  dok uuid;
  kode text := nullif(trim(p ->> 'kode_transaksi'), '');
  ket text := nullif(trim(p ->> 'ket_tambahan'), '');
  cap text := nullif(trim(p ->> 'cap_fasilitas'), '');
  dp text := nullif(trim(p ->> 'dok_pendukung'), '');
begin
  if kode is null then raise exception 'Pilih kode transaksi faktur pajak.'; end if;
  if kode not in ('01', '02', '03', '04', '05', '06', '07', '08', '09', '10') then
    raise exception 'Kode transaksi % tidak dikenal.', kode;
  end if;
  if kode not in ('07', '08') then ket := null; cap := null; end if;
  if kode = '08' then dp := '0'; elsif kode <> '07' then dp := null; end if;
  if kode in ('07', '08') and ket is null then raise exception 'Pilih keterangan tambahan untuk kode transaksi %.', kode; end if;
  dok := simpan_faktur_penjualan(p);
  update faktur_penjualan
     set kode_transaksi = kode, ket_tambahan = ket, cap_fasilitas = cap, dok_pendukung = dp
   where id = dok;
  return dok;
end $$;

revoke execute on function simpan_faktur_penjualan_pajak(jsonb) from public, anon;
grant execute on function simpan_faktur_penjualan_pajak(jsonb) to authenticated;
