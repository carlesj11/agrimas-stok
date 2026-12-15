// Ekspor faktur penjualan ke XML impor Faktur Pajak Keluaran Coretax (TaxInvoiceBulk).
import { sb, q } from './db.js';
import { state, pid } from './state.js';
import { h, toast, modal } from './ui.js';
import { isian, pilihan, awalBulan, hariIni, tgl } from './dokumen.js';

// Kode satuan Coretax untuk barang.
export const SATUAN_CORETAX = [
  ['UM.0033', 'Lainnya'], ['UM.0021', 'Piece'], ['UM.0018', 'Unit'], ['UM.0019', 'Set'], ['UM.0017', 'Lusin'],
  ['UM.0022', 'Boks'], ['UM.0037', 'Karton'], ['UM.0020', 'Lembar'], ['UM.0039', 'Roll'], ['UM.0036', 'Drum'],
  ['UM.0003', 'Kilogram'], ['UM.0004', 'Gram'], ['UM.0001', 'Metrik Ton'], ['UM.0007', 'Liter'], ['UM.0006', 'Kiloliter'],
  ['UM.0013', 'Meter'], ['UM.0012', 'Meter Persegi'], ['UM.0034', 'Meter Kubik'], ['UM.0015', 'Sentimeter'],
];

// Tebakan kode satuan dari teks satuan barang; yang tidak dikenali menjadi Lainnya.
const TEBAK_SATUAN = {
  KG: 'UM.0003', KILO: 'UM.0003', KILOGRAM: 'UM.0003', GR: 'UM.0004', GRAM: 'UM.0004', TON: 'UM.0001',
  L: 'UM.0007', LT: 'UM.0007', LTR: 'UM.0007', LITER: 'UM.0007', LITRE: 'UM.0007',
  PCS: 'UM.0021', PC: 'UM.0021', PIECE: 'UM.0021', BUAH: 'UM.0021', BH: 'UM.0021', BIJI: 'UM.0021',
  UNIT: 'UM.0018', SET: 'UM.0019', LUSIN: 'UM.0017', BOX: 'UM.0022', BOKS: 'UM.0022', DUS: 'UM.0022',
  KARTON: 'UM.0037', CTN: 'UM.0037', LEMBAR: 'UM.0020', LBR: 'UM.0020', ROLL: 'UM.0039', DRUM: 'UM.0036',
  M: 'UM.0013', METER: 'UM.0013',
};
export const tebakSatuan = (satuan) => TEBAK_SATUAN[String(satuan ?? '').trim().toUpperCase()] ?? 'UM.0033';

const r2 = (x) => Math.round((Number(x) + Number.EPSILON) * 100) / 100;
const angkaXml = (x) => String(r2(x));
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const digit = (s) => String(s ?? '').replace(/\D/g, '');
// NPWP lama 15 digit menjadi 16 digit dengan awalan 0.
export const npwp16 = (s) => { const d = digit(s); return d.length === 15 ? `0${d}` : d.length === 16 ? d : null; };

// Identitas pembeli menurut aturan Coretax.
function pembeli(c) {
  const npwp = npwp16(c?.npwp);
  const nitku = digit(c?.nitku);
  if (npwp) return { tin: npwp, dok: 'TIN', nomor: '', idtku: nitku.length === 22 ? nitku : `${npwp}000000` };
  const nik = digit(c?.nik);
  if (nik.length === 16) return { tin: '0000000000000000', dok: 'National ID', nomor: nik, idtku: `${nik}000000` };
  return { tin: '0000000000000000', dok: 'Other', nomor: '-', idtku: '000000', tanpaIdentitas: true };
}

// Tarif PPN keseluruhan faktur bila PPN dicatat di total, bukan per baris (dibulatkan ke angka bulat terdekat).
function tarifKepala(f, baris) {
  const dasar = baris.reduce((s, b) => s + Number(b.dpp), 0) - Number(f.diskon_total);
  if (!(Number(f.ppn_total) > 0) || !(dasar > 0)) return 0;
  const t = r2((Number(f.ppn_total) / dasar) * 100);
  return Math.abs(t - Math.round(t)) < 0.05 ? Math.round(t) : t;
}

// tanpaPpn: perlakuan faktur yang tidak mencatat PPN sama sekali
//   'tambah11'   = harga belum termasuk PPN, tambahkan PPN 11%
//   'termasuk11' = harga sudah termasuk PPN 11%
//   'lewati'     = tidak dimasukkan ke file
export function buatXmlCoretax({ perusahaan, faktur, detail, customerMap, barangMap, kodeTransaksi = '04', tanpaPpn = 'tambah11' }) {
  const npwpPenjual = npwp16(perusahaan.npwp);
  if (!npwpPenjual) throw new Error('NPWP perusahaan belum diisi atau tidak 15/16 digit. Isi dulu di Pengaturan → Perusahaan.');
  const perFaktur = new Map();
  for (const d of detail) (perFaktur.get(d.faktur_id) ?? perFaktur.set(d.faktur_id, []).get(d.faktur_id)).push(d);

  const catatan = { tanpaIdentitas: new Set(), tanpaAlamat: new Set(), tanpaPpn: [], dilewati: [], satuanLainnya: new Set() };
  const isi = [];
  let total = { dpp: 0, ppn: 0 };

  for (const f of faktur) {
    const baris = (perFaktur.get(f.id) ?? []).sort((a, b) => a.urutan - b.urutan);
    if (!baris.length) continue;
    const c = customerMap[f.customer_id];
    const adaPpnBaris = baris.some((b) => Number(b.ppn_persen) > 0);
    let tarifUmum = adaPpnBaris ? 0 : tarifKepala(f, baris);
    let termasuk = false;
    if (!adaPpnBaris && !tarifUmum) {
      catatan.tanpaPpn.push(f.nomor);
      if (tanpaPpn === 'lewati') { catatan.dilewati.push(f.nomor); continue; }
      tarifUmum = 11;
      termasuk = tanpaPpn === 'termasuk11';
    }
    const b0 = pembeli(c);
    if (b0.tanpaIdentitas) catatan.tanpaIdentitas.add(f.nama_customer);
    const alamat = f.alamat_customer || [c?.alamat, c?.kota].filter(Boolean).join(', ');
    if (!alamat) catatan.tanpaAlamat.add(f.nama_customer);

    // Diskon keseluruhan faktur dibagi ke baris sebanding DPP baris.
    const sumDpp = baris.reduce((s, b) => s + Number(b.dpp), 0);
    let sisaDiskon = r2(f.diskon_total);
    const barang = baris.map((b, i) => {
      const alok = i === baris.length - 1 ? sisaDiskon : r2(sumDpp ? (Number(f.diskon_total) * Number(b.dpp)) / sumDpp : 0);
      sisaDiskon = r2(sisaDiskon - alok);
      const tarif = Number(b.ppn_persen) > 0 ? Number(b.ppn_persen) : tarifUmum;
      const pembagi = termasuk ? 1 + tarif / 100 : 1;
      const qty = Number(b.qty);
      const harga = r2(Number(b.harga) / pembagi);
      const bruto = r2(harga * qty);
      let dpp = r2((Number(b.dpp) - alok) / pembagi);
      let diskon = r2(bruto - dpp);
      if (diskon < 0) { diskon = 0; dpp = bruto; }
      // PPN 11% ditulis sebagai 12% x DPP nilai lain 11/12.
      const vatRate = tarif === 11 ? 12 : tarif;
      const dppLain = tarif === 11 ? r2((dpp * 11) / 12) : dpp;
      const ppn = r2((dppLain * vatRate) / 100);
      total.dpp += dpp; total.ppn += ppn;
      const brg = barangMap[b.barang_id] ?? {};
      const unit = brg.satuan_coretax || tebakSatuan(brg.satuan);
      if (!brg.satuan_coretax && unit === 'UM.0033' && brg.satuan) catatan.satuanLainnya.add(String(brg.satuan).toUpperCase());
      return `        <GoodService>
          <Opt>A</Opt>
          <Code>${esc(digit(brg.kode_coretax).padStart(6, '0').slice(0, 6) || '000000')}</Code>
          <Name>${esc(brg.nama ?? '')}</Name>
          <Unit>${unit}</Unit>
          <Price>${angkaXml(harga)}</Price>
          <Qty>${qty}</Qty>
          <TotalDiscount>${angkaXml(diskon)}</TotalDiscount>
          <TaxBase>${angkaXml(dpp)}</TaxBase>
          <OtherTaxBase>${angkaXml(dppLain)}</OtherTaxBase>
          <VATRate>${vatRate}</VATRate>
          <VAT>${angkaXml(ppn)}</VAT>
          <STLGRate>0</STLGRate>
          <STLG>0</STLG>
        </GoodService>`;
    });

    isi.push(`    <TaxInvoice>
      <TaxInvoiceDate>${f.tanggal}</TaxInvoiceDate>
      <TaxInvoiceOpt>Normal</TaxInvoiceOpt>
      <TrxCode>${esc(kodeTransaksi)}</TrxCode>
      <AddInfo />
      <CustomDoc />
      <RefDesc>${esc(f.nomor)}</RefDesc>
      <FacilityStamp />
      <SellerIDTKU>${npwpPenjual}000000</SellerIDTKU>
      <BuyerTin>${b0.tin}</BuyerTin>
      <BuyerDocument>${b0.dok}</BuyerDocument>
      <BuyerCountry>IND</BuyerCountry>
      ${b0.nomor ? `<BuyerDocumentNumber>${esc(b0.nomor)}</BuyerDocumentNumber>` : '<BuyerDocumentNumber />'}
      <BuyerName>${esc(f.nama_customer)}</BuyerName>
      <BuyerAdress>${esc(alamat || '-')}</BuyerAdress>
      ${c?.email ? `<BuyerEmail>${esc(c.email)}</BuyerEmail>` : '<BuyerEmail />'}
      <BuyerIDTKU>${b0.idtku}</BuyerIDTKU>
      <ListOfGoodService>
${barang.join('\n')}
      </ListOfGoodService>
    </TaxInvoice>`);
  }

  const xml = `<?xml version="1.0" encoding="utf-8"?>
<TaxInvoiceBulk xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="TaxInvoice.xsd">
  <TIN>${npwpPenjual}</TIN>
  <ListOfTaxInvoice>
${isi.join('\n')}
  </ListOfTaxInvoice>
</TaxInvoiceBulk>
`;
  return { xml, jumlah: isi.length, dpp: r2(total.dpp), ppn: r2(total.ppn), catatan };
}

async function ambilSemua(query) {
  const hasil = [];
  for (let dari = 0; ; dari += 1000) {
    const bagian = await q(query().range(dari, dari + 999));
    hasil.push(...bagian);
    if (bagian.length < 1000) return hasil;
  }
}

// Dialog ekspor dari halaman Faktur Penjualan.
export function dialogCoretax() {
  const dari = h('input', { type: 'date', value: awalBulan(), required: true });
  const sampai = h('input', { type: 'date', value: hariIni(), required: true });
  const kode = pilihan([
    { value: '04', label: '04 - DPP nilai lain (PPN 12% x 11/12)' },
    { value: '01', label: '01 - Kepada pihak yang bukan pemungut PPN' },
  ], { nilai: '04' });
  const tanpaPpn = pilihan([
    { value: 'tambah11', label: 'Harga belum termasuk PPN, tambahkan PPN 11%' },
    { value: 'termasuk11', label: 'Harga sudah termasuk PPN 11%' },
    { value: 'lewati', label: 'Jangan dimasukkan ke file' },
  ], { nilai: 'tambah11' });
  const hasil = h('div');
  const tombol = h('button', { class: 'tombol tombol-utama', type: 'submit' }, 'Buat File XML');

  const proses = async (e) => {
    e.preventDefault();
    tombol.disabled = true;
    hasil.replaceChildren(h('p', {}, 'Menyiapkan data…'));
    try {
      const faktur = await ambilSemua(() => sb.from('faktur_penjualan').select('*').eq('perusahaan_id', pid()).eq('status', 'aktif')
        .gte('tanggal', dari.value).lte('tanggal', sampai.value).order('tanggal').order('nomor'));
      if (!faktur.length) { hasil.replaceChildren(h('p', {}, 'Tidak ada faktur aktif pada periode ini.')); return; }
      const detail = [];
      for (let i = 0; i < faktur.length; i += 150) {
        const ids = faktur.slice(i, i + 150).map((f) => f.id);
        detail.push(...await ambilSemua(() => sb.from('faktur_penjualan_detail').select('*').in('faktur_id', ids).order('id')));
      }
      const [customer, barang] = await Promise.all([
        ambilSemua(() => sb.from('customer').select('*').eq('perusahaan_id', pid()).order('id')),
        ambilSemua(() => sb.from('barang').select('*').eq('perusahaan_id', pid()).order('id')),
      ]);
      if (customer.length && !('npwp' in customer[0])) throw new Error('Database belum diperbarui. Jalankan dulu supabase/011_coretax.sql di Supabase SQL Editor.');
      const r = buatXmlCoretax({
        perusahaan: state.perusahaan, faktur, detail, kodeTransaksi: kode.value, tanpaPpn: tanpaPpn.value,
        customerMap: Object.fromEntries(customer.map((c) => [c.id, c])),
        barangMap: Object.fromEntries(barang.map((b) => [b.id, b])),
      });
      if (r.jumlah) {
        const url = URL.createObjectURL(new Blob([r.xml], { type: 'application/xml' }));
        const a = h('a', { href: url, download: `coretax-${state.perusahaan.kode}-${dari.value}-sd-${sampai.value}.xml` });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
      }
      const rp = (x) => `Rp ${x.toLocaleString('id-ID', { maximumFractionDigits: 2 })}`;
      const c = r.catatan;
      const daftar = (judul, isi) => isi.length > 0 && h('li', {}, `${judul} (${isi.length}): `, h('span', { class: 'teks-kecil' }, isi.slice(0, 30).join(', ') + (isi.length > 30 ? ', …' : '')));
      hasil.replaceChildren(
        h('p', {}, r.jumlah
          ? `File XML berisi ${r.jumlah} faktur (${tgl(dari.value)} s.d. ${tgl(sampai.value)}), DPP ${rp(r.dpp)}, PPN ${rp(r.ppn)}. File sudah diunduh.`
          : 'Tidak ada faktur yang masuk ke file.'),
        h('ul', { class: 'daftar-peringatan' },
          daftar('Customer tanpa NPWP/NIK yang valid, dikirim sebagai identitas "Other". Lengkapi di Master Data → Customer', [...c.tanpaIdentitas]),
          daftar('Customer tanpa alamat', [...c.tanpaAlamat]),
          daftar(tanpaPpn.value === 'lewati' ? 'Faktur tanpa PPN, tidak dimasukkan' : 'Faktur tanpa PPN di aplikasi, PPN 11% dihitung otomatis', c.tanpaPpn),
          daftar('Satuan yang dikirim sebagai "Lainnya" (UM.0033). Bisa diatur per barang di Master Data → Barang', [...c.satuanLainnya])),
      );
      toast(r.jumlah ? 'File XML Coretax sudah dibuat.' : 'Tidak ada faktur yang diekspor.');
    } catch (err) {
      hasil.replaceChildren(h('p', { class: 'form-error' }, err.message));
    } finally {
      tombol.disabled = false;
    }
  };

  modal('Ekspor ke Coretax', h('form', { class: 'form', onsubmit: proses },
    h('p', { class: 'deskripsi' }, 'Membuat file XML impor Faktur Pajak Keluaran dari faktur penjualan aktif. Upload file ini di Coretax: e-Faktur → Pajak Keluaran → Impor Data.'),
    h('div', { class: 'form-grid' },
      isian('Dari tanggal', dari, { wajib: true }),
      isian('Sampai tanggal', sampai, { wajib: true }),
      isian('Kode transaksi', kode, { penuh: true }),
      isian('Faktur yang tidak mencatat PPN', tanpaPpn, { penuh: true })),
    h('div', { class: 'form-aksi' }, tombol),
    hasil), { lebar: true });
}
