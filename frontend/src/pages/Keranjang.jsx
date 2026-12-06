import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useKeranjang } from '../context/CartContext';
import { api } from '../api/client';
import { rupiah, hariIniIso, durasiHari } from '../utils/format';
import { fotoPaket } from '../utils/fotoProduk';
import PemilihTanggal from '../components/PemilihTanggal';
import { IkonKeranjang, IkonKurang, IkonPanahKanan, IkonSampah, IkonTambah, IkonTenda } from '../components/Ikon';

/**
 * Keranjang — REQ-4.2.7.
 *
 * Sebelum mengizinkan checkout, sisa stok untuk rentang tanggal yang dipilih
 * diperiksa ulang ke server. Keranjang dapat sudah lama tersimpan, dan stok bisa
 * berubah sejak alat ditambahkan (ADR-02 — ketersediaan dihitung saat kueri).
 */
export default function Keranjang() {
  const {
    baris,
    tanggalMulai,
    tanggalSelesai,
    setTanggalMulai,
    setTanggalSelesai,
    ubahKuantitas,
    tambah,
    hapus,
    kosongkan,
    totalItem,
    perkiraanTotal,
    siapCheckout,
  } = useKeranjang();

  const navigate = useNavigate();
  const [galat, setGalat] = useState(null);
  const [kekurangan, setKekurangan] = useState([]);
  const [memeriksa, setMemeriksa] = useState(false);
  const [terhapus, setTerhapus] = useState(null);

  // Hapus langsung, tetapi beri waktu 6 detik untuk mengurungkan.
  useEffect(() => {
    if (!terhapus) return undefined;
    const timer = setTimeout(() => setTerhapus(null), 6000);
    return () => clearTimeout(timer);
  }, [terhapus]);

  function hapusDenganUndo(b) {
    hapus(b.tipe, b.id);
    setTerhapus(b);
  }

  function tanganiKosongkan() {
    if (window.confirm('Kosongkan seluruh keranjang?')) kosongkan();
  }

  const pesanUndo = terhapus && (
    <p className="catatan-info" role="status">
      {terhapus.nama} dihapus dari keranjang.{" "}
      <button type="button" className="tombol-tautan" onClick={() => { tambah(terhapus); setTerhapus(null); }}>
        Urungkan
      </button>
    </p>
  );

  const hari = durasiHari(tanggalMulai, tanggalSelesai);

  // Periksa ketersediaan setiap kali keranjang atau rentang tanggal berubah.
  useEffect(() => {
    if (!siapCheckout) {
      setKekurangan([]);
      return;
    }

    let dibatalkan = false;
    const itemIds = baris.filter((b) => b.tipe === 'ITEM').map((b) => b.id);

    if (itemIds.length === 0) {
      setKekurangan([]);
      return;
    }

    api.pesanan
      .periksaKetersediaan({ item_ids: itemIds.join(','), mulai: tanggalMulai, selesai: tanggalSelesai })
      .then((hasil) => {
        if (dibatalkan) return;

        // Bandingkan jumlah di keranjang dengan sisa yang dilaporkan server.
        const kurang = baris
          .filter((b) => b.tipe === 'ITEM')
          .map((b) => {
            const info = hasil.data.ketersediaan.find((k) => String(k.item_id) === String(b.id));
            const tersedia = info ? info.tersedia : 0;
            return b.kuantitas > tersedia ? { nama: b.nama, diminta: b.kuantitas, tersedia } : null;
          })
          .filter(Boolean);

        setKekurangan(kurang);
      })
      .catch(() => {
        // Kegagalan pemeriksaan tidak memblokir; backend tetap memvalidasi saat checkout.
        if (!dibatalkan) setKekurangan([]);
      });

    return () => {
      dibatalkan = true;
    };
  }, [baris, tanggalMulai, tanggalSelesai, siapCheckout]);

  function lanjutCheckout() {
    setGalat(null);

    if (!siapCheckout) {
      setGalat('Pilih tanggal mulai dan selesai terlebih dahulu.');
      return;
    }
    if (kekurangan.length > 0) {
      setGalat('Perbaiki jumlah alat yang melebihi stok sebelum melanjutkan.');
      return;
    }

    setMemeriksa(true);
    navigate('/checkout');
  }

  if (baris.length === 0) {
    return (
      <section className="halaman">
        <h1>Keranjang</h1>
        {pesanUndo}
        <div className="krj-kosong">
          <span className="krj-kosong-ikon"><IkonKeranjang ukuran="xl" /></span>
          <p className="pesan-kosong">Keranjang Anda masih kosong.</p>
          <p className="krj-kosong-bantu">Pilih alat atau paket sewa, lalu atur tanggalnya di sini.</p>
          <Link to="/katalog" className="tombol-utama">
            Lihat katalog
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section className="halaman">
      <h1>Keranjang</h1>
      <p className="catatan-kecil">{totalItem} unit dalam keranjang</p>
      {pesanUndo}

      <div className="krj">
        <ul className="krj-daftar">
          {baris.map((b) => {
            const kurang = kekurangan.find((k) => k.nama === b.nama);
            const foto = b.foto || (b.tipe === 'BUNDLE' ? fotoPaket(b.nama) : null);
            return (
              <li key={`${b.tipe}:${b.id}`} className={kurang ? 'krj-item krj-item-masalah' : 'krj-item'}>
                <div className="krj-foto">
                  {foto ? <img src={foto} alt="" width="88" height="88" loading="lazy" /> : <IkonTenda ukuran="xl" />}
                </div>

                <div className="krj-info">
                  <h2>
                    {b.tipe === 'ITEM' ? <Link to={`/katalog/${b.id}`}>{b.nama}</Link> : b.nama}
                  </h2>
                  <p>
                    {b.tipe === 'BUNDLE' && <span className="krj-lencana">Paket</span>}
                    {rupiah(b.harga)} / hari
                  </p>
                  {kurang && (
                    <p className="pesan-galat kecil" role="alert">
                      Hanya {kurang.tersedia} unit tersedia pada tanggal ini.
                    </p>
                  )}
                </div>

                <p className="krj-subtotal">
                  <strong>{rupiah(b.harga * b.kuantitas * (hari || 1))}</strong>
                  {hari > 0 && <small>{b.kuantitas} unit × {hari} hari</small>}
                </p>

                <div className="krj-kontrol">
                  <div className="det-stepper" role="group" aria-label={`Jumlah ${b.nama}`}>
                    <button
                      type="button"
                      aria-label={`Kurangi jumlah ${b.nama}`}
                      disabled={b.kuantitas <= 1}
                      onClick={() => ubahKuantitas(b.tipe, b.id, b.kuantitas - 1)}
                    >
                      <IkonKurang />
                    </button>
                    <input
                      type="number"
                      name="kuantitas"
                      inputMode="numeric"
                      min="1"
                      value={b.kuantitas}
                      onChange={(e) => ubahKuantitas(b.tipe, b.id, Math.max(1, Number(e.target.value) || 1))}
                      aria-label={`Jumlah ${b.nama}`}
                    />
                    <button type="button" aria-label={`Tambah jumlah ${b.nama}`} onClick={() => ubahKuantitas(b.tipe, b.id, b.kuantitas + 1)}>
                      <IkonTambah />
                    </button>
                  </div>

                  <button type="button" className="krj-hapus" onClick={() => hapusDenganUndo(b)} aria-label={`Hapus ${b.nama}`}>
                    <IkonSampah ukuran="sm" /> Hapus
                  </button>
                </div>
              </li>
            );
          })}
        </ul>

        <aside className="krj-ringkasan" aria-label="Ringkasan sewa">
          <h2>Ringkasan sewa</h2>

          <div className="krj-tanggal">
            <span className="det-label">TANGGAL SEWA</span>
            <PemilihTanggal
              mulai={tanggalMulai}
              selesai={tanggalSelesai}
              minMulai={hariIniIso()}
              onBerubah={({ mulai, selesai }) => {
                setTanggalMulai(mulai);
                setTanggalSelesai(selesai);
              }}
            />
          </div>

          {hari > 0 ? (
            <dl className="det-rincian">
              <div>
                <dt>Durasi</dt>
                <dd>{hari} hari</dd>
              </div>
              <div>
                <dt>Jumlah unit</dt>
                <dd>{totalItem}</dd>
              </div>
              <div className="det-total">
                <dt>Perkiraan total</dt>
                <dd>{rupiah(perkiraanTotal * hari)}</dd>
              </div>
            </dl>
          ) : (
            <p className="krj-bantu">Pilih tanggal sewa untuk melihat perkiraan total.</p>
          )}

          <p className="det-bantu">
            Nilai akhir dihitung ulang oleh server saat checkout, memakai tarif yang berlaku pada saat itu.
          </p>

          {galat && (
            <p className="pesan-galat" role="alert">
              {galat}
            </p>
          )}

          <button type="button" className="tombol-utama tombol-besar tombol-lebar" onClick={lanjutCheckout} disabled={memeriksa}>
            Lanjut ke checkout <IkonPanahKanan ukuran="sm" />
          </button>

          <div className="krj-tautan">
            <Link to="/katalog">Tambah alat lain</Link>
            <button type="button" className="krj-bahaya" onClick={tanganiKosongkan}>
              Kosongkan keranjang
            </button>
          </div>
        </aside>
      </div>
    </section>
  );
}
