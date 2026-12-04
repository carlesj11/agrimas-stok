-- =====================================================================
-- Ubah surat jalan masuk yang belum difakturkan menjadi faktur supplier langsung
--
-- Untuk data lama dari alur PO -> surat jalan masuk yang belum pernah dibuatkan faktur
-- supplier. Setelah pembelian diubah menjadi faktur supplier langsung, surat jalan seperti
-- ini tidak bisa lagi difakturkan lewat menu, sehingga tidak muncul di laporan per faktur.
--
-- Untuk setiap surat jalan masuk aktif yang belum punya faktur (semua perusahaan):
--   * dibuat satu faktur supplier langsung: supplier, gudang, tanggal, barang, dan qty dari
--     surat jalan; harga, diskon, dan PPN per baris dari PO-nya. Jatuh tempo = tanggal + 30 hari.
--   * nomor faktur = nomor surat jalan (bisa diganti nanti lewat tombol Edit di faktur).
--   * baris kartu stok surat jalan dipindahkan ke faktur itu. Stok dan HPP TIDAK berubah.
--   * surat jalan ditandai batal dengan alasan "Diubah menjadi faktur supplier ...", supaya
--     tidak terhitung dua kali di laporan. Pembatalan ini tidak mengubah stok.
-- Surat jalan yang punya retur pembelian aktif dilewati (disebutkan di hasil).
--
-- Jalankan sekali di Supabase SQL Editor, setelah 010. Aman dijalankan ulang: surat jalan
-- yang sudah diubah tidak diproses lagi.
-- =====================================================================

do $$
declare
  sj record;
  sd record;
  pd record;
  po record;
  hb record;
  fb uuid;
  v_nomor text;
  v_harga numeric;
  v_dp numeric;
  v_dn numeric;
  v_pp numeric;
  v_dt numeric;
  v_pt numeric;
  i int;
  sub numeric;
begin
  for sj in select * from surat_jalan_masuk where status = 'aktif' and faktur_id is null order by tanggal, dibuat_pada loop
    if exists (select 1 from retur_pembelian where sj_id = sj.id and status = 'aktif') then
      raise notice 'Dilewati: surat jalan % punya retur pembelian aktif.', sj.nomor;
      continue;
    end if;

    v_nomor := upper(btrim(sj.nomor));
    if exists (select 1 from faktur_pembelian where perusahaan_id = sj.perusahaan_id and upper(btrim(nomor)) = v_nomor) then
      v_nomor := v_nomor || '-SJ';
    end if;

    -- Diskon dan PPN keseluruhan PO ikut dipindah bila PO itu hanya punya satu surat jalan aktif.
    select * into po from purchase_order where id = sj.po_id;
    -- (surat jalan yang sudah diubah oleh skrip ini tetap dihitung)
    if (select count(*) from surat_jalan_masuk
         where po_id = sj.po_id
           and (status = 'aktif' or alasan_batal like 'DIUBAH MENJADI FAKTUR SUPPLIER %')) = 1 then
      v_dt := coalesce(po.diskon_total, 0); v_pt := coalesce(po.ppn_total, 0);
    else
      v_dt := 0; v_pt := 0;
    end if;

    insert into faktur_pembelian (perusahaan_id, nomor, tanggal, jatuh_tempo, supplier_id, gudang_id, keterangan,
                                  diskon_total, ppn_total, dibuat_oleh, dibuat_pada)
    values (sj.perusahaan_id, v_nomor, sj.tanggal, sj.tanggal + 30, sj.supplier_id, sj.gudang_id,
            concat_ws(' - ', 'Dari surat jalan ' || sj.nomor || coalesce(' / PO ' || po.nomor, ''), sj.keterangan),
            v_dt, v_pt, sj.dibuat_oleh, sj.dibuat_pada)
    returning id into fb;

    i := 0; sub := 0;
    for sd in select * from sj_masuk_detail where sj_id = sj.id order by id loop
      i := i + 1;
      select * into pd from po_detail where id = sd.po_detail_id;
      if found then
        v_harga := pd.harga; v_dp := pd.diskon_persen; v_pp := pd.ppn_persen;
        v_dn := round(pd.diskon_nominal / pd.qty * sd.qty, 2);
      else
        v_harga := round(sd.harga, 2); v_dp := 0; v_dn := 0; v_pp := 0;
      end if;
      hb := _hitung_baris(sd.qty, v_harga, v_dp, v_dn, v_pp);
      insert into faktur_pembelian_detail (perusahaan_id, faktur_id, urutan, barang_id, qty, harga, diskon_persen,
                                           diskon_nominal, ppn_persen, dpp, ppn, subtotal)
      values (sj.perusahaan_id, fb, i, sd.barang_id, sd.qty, v_harga, v_dp, v_dn, v_pp, hb.dpp, hb.ppn, hb.subtotal);
      sub := sub + hb.subtotal;
    end loop;
    update faktur_pembelian set subtotal = sub, total = sub - diskon_total + ppn_total where id = fb;

    -- Kartu stok pindah ke faktur; qty dan HPP tetap sama.
    update mutasi_stok
       set dokumen_tabel = 'faktur_pembelian', dokumen_id = fb, jenis = 'FB', nomor = v_nomor
     where dokumen_tabel = 'surat_jalan_masuk' and dokumen_id = sj.id;

    update surat_jalan_masuk
       set status = 'batal', alasan_batal = 'Diubah menjadi faktur supplier ' || v_nomor, dibatalkan_pada = now()
     where id = sj.id;

    raise notice 'Surat jalan % -> faktur supplier % (total %).', sj.nomor, v_nomor, sub - v_dt + v_pt;
  end loop;
end $$;

-- Hasil: faktur yang dibuat dari surat jalan.
select p.kode as perusahaan, f.nomor as faktur, f.tanggal, s.nama as supplier, g.nama as gudang, f.total, f.keterangan
  from faktur_pembelian f
  join perusahaan p on p.id = f.perusahaan_id
  join supplier s on s.id = f.supplier_id
  join gudang g on g.id = f.gudang_id
 where f.keterangan like 'DARI SURAT JALAN %' or f.keterangan like 'Dari surat jalan %'
 order by p.kode, f.tanggal, f.nomor;
