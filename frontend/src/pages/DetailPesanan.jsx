import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth, PERAN } from '../context/AuthContext';
import {
  rupiah,
  tanggal,
  tanggalJam,
  labelStatus,
  kelasStatus,
  durasiHari,
  hitungMundur,
} from '../utils/format';
import Rangka from '../components/Rangka';
import LiniMasaStatus from '../components/LiniMasaStatus';

/** Daftar pesanan yang boleh dibuka tiap peran (tautan "kembali"). */
const DAFTAR_PESANAN = {
  [PERAN.PELANGGAN]: '/pesanan-saya',
  [PERAN.PETUGAS]: '/petugas/tugas',
  [PERAN.ADMIN]: '/admin/pesanan',
};

/**
 * Detail pesanan — REQ-4.2.10, REQ-4.4.2, REQ-4.5.3, REQ-4.7.2.
 *
 * Satu halaman melayani tiga peran dengan cakupan berbeda. Backend yang menentukan
 * apa yang boleh terlihat; antarmuka hanya menyembunyikan bagian yang tidak relevan.
 */
export default function DetailPesanan() {
  const { orderId } = useParams();
  const { peran } = useAuth();

  const [pesanan, setPesanan] = useState(null);
  const [memuat, setMemuat] = useState(true);
  const [galat, setGalat] = useState(null);
  const [sisaDetik, setSisaDetik] = useState(null);
  const [sedangAksi, setSedangAksi] = useState(false);
  const [pesanAksi, setPesanAksi] = useState(null);
  const [checklist, setChecklist] = useState([]);
  const [denda, setDenda] = useState([]);

  const muat = useCallback(async () => {
    setGalat(null);
    try {
      const hasil = await api.pesanan.detail(orderId);
      setPesanan(hasil.data);

      // Hitung mundur hanya relevan saat menunggu pembayaran.
      if (hasil.data.pesanan.status === 'MENUNGGU_PEMBAYARAN' && hasil.data.pesanan.batas_pembayaran) {
        const batas = new Date(hasil.data.pesanan.batas_pembayaran).getTime();
        setSisaDetik(Math.max(0, Math.floor((batas - Date.now()) / 1000)));
      } else {
        setSisaDetik(null);
      }

      // Checklist serah-terima dan denda tidak termasuk dalam payload detail
      // pesanan; keduanya diambil dari endpoint masing-masing. Kegagalan salah
      // satu tidak boleh menggagalkan tampilan utama.
      const [hasilChecklist, hasilDenda] = await Promise.allSettled([
        api.serahTerima.checklist(orderId),
        api.denda.pesanan(orderId),
      ]);
      setChecklist(hasilChecklist.status === 'fulfilled' ? hasilChecklist.value.data || [] : []);
      setDenda(hasilDenda.status === 'fulfilled' ? hasilDenda.value.data?.denda || [] : []);
    } catch (err) {
      setGalat(err.message);
    } finally {
      setMemuat(false);
    }
  }, [orderId]);

  useEffect(() => {
    setMemuat(true);
    muat();
  }, [muat]);

  // Hitung mundur berjalan tiap detik; saat mencapai nol, status dimuat ulang
  // karena backend menjadwalkan pembatalan pesanan kedaluwarsa.
  useEffect(() => {
    if (sisaDetik === null || sisaDetik <= 0) return;

    const pewaktu = setInterval(() => {
      setSisaDetik((sebelumnya) => {
        if (sebelumnya === null) return null;
        const berikutnya = sebelumnya - 1;
        if (berikutnya <= 0) {
          // Beri jeda singkat agar job pembatalan backend sempat berjalan.
          setTimeout(muat, 1500);
          return 0;
        }
        return berikutnya;
      });
    }, 1000);

    return () => clearInterval(pewaktu);
  }, [sisaDetik === null, muat]);

  async function jalankanAksi(aksi, pesanSukses) {
    setSedangAksi(true);
    setPesanAksi(null);
    try {
      await aksi();
      setPesanAksi({ jenis: 'sukses', teks: pesanSukses });
      await muat();
    } catch (err) {
      setPesanAksi({ jenis: 'galat', teks: err.message });
    } finally {
      setSedangAksi(false);
    }
  }

  async function bayarSekarang() {
    setSedangAksi(true);
    setPesanAksi(null);
    try {
      const hasil = await api.pembayaran.buat(orderId);
      // Xendit memberi redirect_url (halaman bayar); Midtrans Snap (alternatif) memberi token untuk popup.
      if (window.snap && hasil.data.token) {
        window.snap.pay(hasil.data.token, {
          onSuccess: () => muat(),
          onPending: () => muat(),
          onError: () => setPesanAksi({ jenis: 'galat', teks: 'Pembayaran gagal diproses.' }),
          onClose: () => setPesanAksi({ jenis: 'galat', teks: 'Jendela pembayaran ditutup sebelum selesai.' }),
        });
      } else if (hasil.data.redirect_url) {
        window.location.href = hasil.data.redirect_url;
      } else {
        setPesanAksi({
          jenis: 'galat',
          teks: 'Halaman pembayaran tidak tersedia. Hubungi petugas untuk menyelesaikan pembayaran.',
        });
      }
    } catch (err) {
      setPesanAksi({ jenis: 'galat', teks: err.message });
    } finally {
      setSedangAksi(false);
    }
  }

  async function bayarDenda() {
    setSedangAksi(true);
    setPesanAksi(null);
    try {
      const hasil = await api.pembayaran.bayarDenda(orderId);
      if (hasil.data.redirect_url) {
        window.location.href = hasil.data.redirect_url;
      } else if (hasil.data.mode_mock) {
        setPesanAksi({ jenis: 'sukses', teks: hasil.data.pesan_mock });
        await muat();
      } else {
        setPesanAksi({ jenis: 'galat', teks: 'Halaman pembayaran denda tidak tersedia. Hubungi petugas.' });
      }
    } catch (err) {
      setPesanAksi({ jenis: 'galat', teks: err.message });
    } finally {
      setSedangAksi(false);
    }
  }

  if (memuat) return <section className="halaman"><Rangka teks="Memuat pesanan…" /></section>;

  if (galat) {
    return (
      <section className="halaman">
        <p className="pesan-galat" role="alert">{galat}</p>
        <Link to={DAFTAR_PESANAN[peran]}>Kembali ke daftar pesanan</Link>
      </section>
    );
  }

  if (!pesanan) return null;

  // Backend mengirim { data: { pesanan } }, dan item ada DI DALAM objek pesanan.
  const p = pesanan.pesanan;
  const items = p.items || [];
  const totalDenda = denda.reduce((jumlah, d) => jumlah + Number(d.nominal || 0), 0);
  const bolehBatalkan = p.status === 'MENUNGGU_PEMBAYARAN';

  const kode = p.kode_pesanan || p.order_id;
  const hari = durasiHari(p.tanggal_mulai, p.tanggal_selesai);
  const lokasi = p.lokasi_pengambilan || 'Lokasi utama';
  const subtotal = (baris) => baris.harga_satuan * baris.kuantitas * hari;
  const dendaBelumLunas = denda.filter((d) => d.status_pelunasan !== 'LUNAS').reduce((j, d) => j + Number(d.nominal || 0), 0);
  const adaDendaBelumLunas = dendaBelumLunas > 0;
  const dendaLunas = totalDenda - dendaBelumLunas;
  // Sewa dibayar di awal; yang masih harus dibayar setelah itu hanya denda yang belum lunas.
  const sewaSudahDibayar = ['DIBAYAR', 'DISIAPKAN', 'SEDANG_DISEWA', 'DIKEMBALIKAN', 'SELESAI'].includes(p.status);
  const perluDibayar = p.status === 'MENUNGGU_PEMBAYARAN' ? Number(p.total_akhir) : dendaBelumLunas;
  const bolehBayarDenda = p.status === 'DIKEMBALIKAN' && adaDendaBelumLunas;

  const langkahBerikut = {
    MENUNGGU_PEMBAYARAN: 'Selesaikan pembayaran agar alatmu terkunci.',
    DIBAYAR: 'Pembayaran diterima. Petugas sedang menyiapkan alat.',
    DISIAPKAN: 'Alat siap. Datang ke basecamp pada tanggal mulai dan tunjukkan kode pesanan.',
    SEDANG_DISEWA: 'Alat sedang kamu sewa. Kembalikan sesuai jadwal agar bebas denda.',
    DIKEMBALIKAN: totalDenda > 0 ? 'Alat sudah kembali. Lunasi denda agar pesanan selesai.' : 'Alat sudah kembali. Pesanan akan segera diselesaikan.',
    SELESAI: 'Pesanan selesai. Terima kasih sudah menyewa!',
    DIBATALKAN: 'Pesanan ini dibatalkan.',
    GAGAL_KEDALUWARSA: 'Batas waktu bayar terlewat, pesanan dibatalkan otomatis.',
  }[p.status];

  const kotakHitung = p.status === 'MENUNGGU_PEMBAYARAN' && sisaDetik !== null && (
    <div className={sisaDetik > 0 ? 'kotak-hitung-mundur' : 'kotak-hitung-mundur lewat'}>
      {sisaDetik > 0 ? (
        <>
          <p>Selesaikan pembayaran dalam:</p>
          <p className="angka-hitung-mundur">{hitungMundur(sisaDetik)}</p>
        </>
      ) : (
        <p>Batas waktu pembayaran telah lewat. Pesanan akan segera dibatalkan otomatis.</p>
      )}
    </div>
  );

  const pesanTindakan = pesanAksi && (
    <p className={pesanAksi.jenis === 'galat' ? 'pesan-galat' : 'pesan-sukses'} role="alert">
      {pesanAksi.teks}
    </p>
  );

  const tabelAlat = (
    <div className="adm-gulir">
      <table className="tabel">
        <thead>
          <tr><th>Alat</th><th>Jumlah</th><th>Tarif / hari</th><th>Subtotal</th></tr>
        </thead>
        <tbody>
          {items.map((baris, i) => (
            <tr key={baris.order_item_id || i}>
              <td>
                {baris.nama}
                {baris.tipe === 'BUNDLE' && <span className="catatan-kecil"> (paket)</span>}
              </td>
              <td>{baris.kuantitas}</td>
              <td>{rupiah(baris.harga_satuan)}</td>
              <td>{rupiah(subtotal(baris))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  const daftarAlat = (tampilkanHarga) => (
    <ul className="psn-daftar-alat">
      {items.map((baris, i) => (
        <li key={baris.order_item_id || i}>
          <b>{baris.kuantitas}×</b>
          <span>
            {baris.nama}
            {baris.tipe === 'BUNDLE' && <small> paket</small>}
          </span>
          {tampilkanHarga && <em>{rupiah(subtotal(baris))}</em>}
        </li>
      ))}
    </ul>
  );

  const blokChecklist = checklist.length > 0 && (
    <section className="blok">
      <h2>Checklist serah-terima</h2>
      {checklist.map((c) => (
        <div key={c.checklist_id} className="blok-checklist">
          <h3>{c.tipe === 'SERAH' ? 'Saat penyerahan' : 'Saat pengembalian'}</h3>
          <p className="catatan-kecil">
            Dicatat oleh {c.petugas || 'petugas'} pada {tanggalJam(c.waktu_aktual)}
          </p>
          <ul className="daftar-checklist">
            {c.items.map((it, i) => (
              <li key={it.checklist_item_id || i}>
                <strong>{it.nama}</strong> ({it.kode_barang}) — {it.kuantitas} unit, kondisi: {it.kondisi}
                {it.kelengkapan && <> · kelengkapan: {typeof it.kelengkapan === 'string' ? it.kelengkapan : 'lengkap'}</>}
                {it.catatan && <em> · {it.catatan}</em>}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );

  const blokDenda = denda.length > 0 && (
    <section className="blok">
      <h2>Denda</h2>
      <div className="adm-gulir">
        <table className="tabel">
          <thead>
            <tr><th>Jenis</th><th>Keterangan</th><th>Nominal</th><th>Status</th></tr>
          </thead>
          <tbody>
            {denda.map((d) => (
              <tr key={d.penalty_id}>
                <td>{d.tipe === 'DENDA_KETERLAMBATAN' ? 'Keterlambatan' : 'Ganti rugi'}</td>
                <td>
                  {d.tipe === 'DENDA_KETERLAMBATAN'
                    ? 'Terlambat ' + d.durasi_terlambat_menit + ' menit'
                    : d.alasan_penyesuaian || 'Ganti rugi'}
                </td>
                <td>{rupiah(d.nominal)}</td>
                <td>
                  <span className={d.status_pelunasan === 'LUNAS' ? 'lencana-status selesai' : 'lencana-status menunggu'}>
                    {d.status_pelunasan === 'LUNAS' ? 'Lunas' : 'Belum lunas'}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="total-besar">Total denda: {rupiah(totalDenda)}</p>
    </section>
  );

  const blokCatatan = p.catatan && (
    <section className="blok">
      <h2>Catatan penyewa</h2>
      <p>{p.catatan}</p>
    </section>
  );

  const rincianBiaya = (
    <dl className="daftar-data">
      <dt>{sewaSudahDibayar ? 'Sewa (sudah dibayar)' : 'Sewa'}</dt>
      <dd>{rupiah(p.total_sewa)}</dd>
      {totalDenda > 0 && (
        <>
          <dt>Denda dan ganti rugi</dt>
          <dd>{rupiah(totalDenda)}</dd>
          {dendaLunas > 0 && (<><dt>Denda sudah lunas</dt><dd>{rupiah(dendaLunas)}</dd></>)}
        </>
      )}
      {perluDibayar > 0 && (
        <>
          <dt>{p.status === 'MENUNGGU_PEMBAYARAN' ? 'Total bayar' : 'Perlu dibayar'}</dt>
          <dd className="total-besar">{rupiah(perluDibayar)}</dd>
        </>
      )}
    </dl>
  );

  const remah = (
    <nav className="remah">
      <Link to={DAFTAR_PESANAN[peran]}>{peran === PERAN.PETUGAS ? 'Tugas' : 'Pesanan'}</Link> /{' '}
      <span>#{kode}</span>
    </nav>
  );

  // ─── Petugas: tampilan lapangan, aksi di atas, tanpa rincian pembayaran ───
  if (peran === PERAN.PETUGAS) {
    return (
      <section className="halaman psn psn-petugas">
        {remah}
        <header className="psn-lapangan">
          <div className="psn-lapangan-judul">
            <h1>#{kode}</h1>
            <span className={kelasStatus(p.status)}>{labelStatus(p.status)}</span>
          </div>
          <dl className="psn-lapangan-data">
            <div><dt>Penyewa</dt><dd>{p.pelanggan || '-'}</dd></div>
            <div><dt>Telepon</dt><dd>{p.pelanggan_telepon ? <a href={'tel:' + p.pelanggan_telepon}>{p.pelanggan_telepon}</a> : '-'}</dd></div>
            <div><dt>Jadwal</dt><dd>{tanggal(p.tanggal_mulai)} sampai {tanggal(p.tanggal_selesai)} ({hari} hari)</dd></div>
            <div><dt>Lokasi</dt><dd>{lokasi}</dd></div>
          </dl>
          <div className="psn-lapangan-aksi">
            {p.status === 'DISIAPKAN' && (
              <Link to={'/petugas/checklist/' + p.order_id + '/SERAH'} className="tombol-utama tombol-besar">Serahkan alat</Link>
            )}
            {p.status === 'SEDANG_DISEWA' && (
              <Link to={'/petugas/checklist/' + p.order_id + '/KEMBALI'} className="tombol-utama tombol-besar">Terima pengembalian</Link>
            )}
            {!['DISIAPKAN', 'SEDANG_DISEWA'].includes(p.status) && langkahBerikut && <p className="catatan-info">{langkahBerikut}</p>}
          </div>
        </header>
        <section className="blok">
          <h2>Alat yang diperiksa</h2>
          {daftarAlat(false)}
        </section>
        {blokChecklist}
        {blokDenda}
        {blokCatatan}
      </section>
    );
  }

  // ─── Admin: konsol operasional, ringkasan di atas, panel tindakan di samping ───
  if (peran === PERAN.ADMIN) {
    return (
      <section className="halaman psn psn-admin">
        {remah}
        <div className="kepala-detail">
          <h1>Pesanan #{kode}</h1>
          <span className={kelasStatus(p.status)}>{labelStatus(p.status)}</span>
        </div>
        <ul className="psn-chip-data">
          <li><small>Penyewa</small>{p.pelanggan || '-'}</li>
          <li><small>Telepon</small>{p.pelanggan_telepon || '-'}</li>
          <li><small>Jadwal</small>{tanggal(p.tanggal_mulai)} sampai {tanggal(p.tanggal_selesai)}</li>
          <li><small>Durasi</small>{hari} hari</li>
          <li><small>Lokasi</small>{lokasi}</li>
        </ul>
        <LiniMasaStatus status={p.status} />
        <div className="tata-detail-pesanan">
          <div className="kolom-utama">
            <section className="blok">
              <h2>Alat yang disewa</h2>
              {tabelAlat}
            </section>
            {blokChecklist}
            {blokDenda}
            {blokCatatan}
          </div>
          <aside className="kolom-ringkasan psn-panel-admin">
            <h2>Tindakan</h2>
            {pesanTindakan}
            {p.status === 'DIBAYAR' && (
              <button
                type="button"
                className="tombol-utama lebar-penuh"
                disabled={sedangAksi}
                onClick={() => jalankanAksi(() => api.pesanan.tandaiSiap(orderId), 'Pesanan ditandai siap diambil.')}
              >
                Tandai siap diambil
              </button>
            )}
            {p.status === 'DIKEMBALIKAN' && (
              <button
                type="button"
                className="tombol-utama lebar-penuh"
                disabled={sedangAksi}
                onClick={() => {
                  if (!window.confirm('Selesaikan pesanan ini? Status akan menjadi Selesai dan tidak dapat diubah lagi.')) return;
                  jalankanAksi(() => api.denda.selesaikan(orderId), 'Pesanan diselesaikan.');
                }}
              >
                Selesaikan pesanan
              </button>
            )}
            {adaDendaBelumLunas && (
              <Link to="/admin/denda" className="tombol-sekunder lebar-penuh">Kelola denda</Link>
            )}
            {!['DIBAYAR', 'DIKEMBALIKAN'].includes(p.status) && !adaDendaBelumLunas && (
              <p className="catatan-info">Tidak ada tindakan yang menunggu untuk status ini.</p>
            )}
            <h2>Pembayaran</h2>
            {rincianBiaya}
          </aside>
        </div>
      </section>
    );
  }

  // ─── Pelanggan: tiket pesanan, langkah berikutnya jelas, satu kolom ───
  return (
    <section className="halaman psn psn-pelanggan">
      {remah}
      <header className="psn-tiket">
        <div className="psn-tiket-atas">
          <div>
            <small>Pesanan</small>
            <h1>#{kode}</h1>
          </div>
          <span className={kelasStatus(p.status)}>{labelStatus(p.status)}</span>
        </div>
        {langkahBerikut && <p className="psn-langkah">{langkahBerikut}</p>}
        {kotakHitung}
        <p className="psn-tiket-jadwal">
          {tanggal(p.tanggal_mulai)} sampai {tanggal(p.tanggal_selesai)} · {hari} hari · {lokasi}
        </p>
        <div className="psn-tiket-aksi">
          <div>
            <small>{perluDibayar > 0 ? (p.status === 'MENUNGGU_PEMBAYARAN' ? 'Total' : 'Denda yang harus dibayar') : 'Total sewa'}</small>
            <strong>{rupiah(perluDibayar > 0 ? perluDibayar : p.total_sewa)}</strong>
          </div>
          <div className="psn-tiket-tombol">
            {pesanTindakan}
            {p.status === 'MENUNGGU_PEMBAYARAN' && (
              <button type="button" className="tombol-utama tombol-besar" onClick={bayarSekarang} disabled={sedangAksi}>
                {sedangAksi ? 'Membuka pembayaran…' : 'Bayar sekarang'}
              </button>
            )}
            {bolehBayarDenda && (
              <button type="button" className="tombol-utama tombol-besar" onClick={bayarDenda} disabled={sedangAksi}>
                {sedangAksi ? 'Membuka pembayaran…' : 'Bayar denda'}
              </button>
            )}
            {bolehBatalkan && (
              <button
                type="button"
                className="tombol-sekunder"
                disabled={sedangAksi}
                onClick={() => {
                  if (!window.confirm('Batalkan pesanan ini? Alat yang sudah dipesan akan dilepas dan tindakan ini tidak dapat diurungkan.')) return;
                  jalankanAksi(() => api.pesanan.batalkan(orderId), 'Pesanan berhasil dibatalkan.');
                }}
              >
                Batalkan pesanan
              </button>
            )}
          </div>
        </div>
      </header>
      <LiniMasaStatus status={p.status} />
      <div className="psn-kolom-sempit">
        <section className="blok">
          <h2>Alat yang disewa</h2>
          {daftarAlat(true)}
          {rincianBiaya}
        </section>
        {blokChecklist}
        {blokDenda}
        {blokCatatan}
      </div>
    </section>
  );
}
