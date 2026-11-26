import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth, LABEL_PERAN, PERAN } from '../context/AuthContext';
import { api } from '../api/client';
import { IkonCentang, IkonPanahKanan } from '../components/Ikon';

/**
 * Profil pengguna — REQ-4.1.6.
 *
 * Inilah sumber data penyewa yang dipakai saat checkout: pelanggan mengisi sekali di
 * sini, lalu tidak diminta mengetik ulang. Yang dapat diubah hanya nama dan nomor
 * telepon, sesuai yang diterima dan disimpan backend (PATCH /auth/me).
 */
export default function Profil() {
  const { perbaruiProfil } = useAuth();

  const [profil, setProfil] = useState(null);
  const [formulir, setFormulir] = useState({ nama: '', nomor_telepon: '' });
  const [tersimpan, setTersimpan] = useState({ nama: '', nomor_telepon: '' });
  const [memuat, setMemuat] = useState(true);
  const [galatMuat, setGalatMuat] = useState(null);
  const [galat, setGalat] = useState(null);
  const [berhasil, setBerhasil] = useState(false);
  const [menyimpan, setMenyimpan] = useState(false);

  // Ambil profil terbaru dari server, bukan hanya dari localStorage — data di
  // penyimpanan lokal bisa tertinggal bila profil diubah dari perangkat lain.
  const muat = useCallback(() => {
    let dibatalkan = false;
    setMemuat(true);
    setGalatMuat(null);

    api.auth
      .saya()
      .then((hasil) => {
        if (dibatalkan) return;
        const p = hasil.data.pengguna;
        const nilai = { nama: p.nama || '', nomor_telepon: p.nomor_telepon || '' };
        setProfil(p);
        setFormulir(nilai);
        setTersimpan(nilai);
      })
      .catch((err) => {
        if (!dibatalkan) setGalatMuat(err.message);
      })
      .finally(() => {
        if (!dibatalkan) setMemuat(false);
      });

    return () => {
      dibatalkan = true;
    };
  }, []);

  useEffect(() => muat(), [muat]);

  const berubah = formulir.nama !== tersimpan.nama || formulir.nomor_telepon !== tersimpan.nomor_telepon;

  function ubah(kolom, nilai) {
    setFormulir((f) => ({ ...f, [kolom]: nilai }));
    setBerhasil(false);
  }

  async function simpan(e) {
    e.preventDefault();
    setGalat(null);
    setBerhasil(false);
    setMenyimpan(true);

    try {
      const baru = await perbaruiProfil(formulir);
      const nilai = { nama: baru.nama || '', nomor_telepon: baru.nomor_telepon || '' };
      setProfil((p) => ({ ...p, ...baru }));
      setFormulir(nilai);
      setTersimpan(nilai);
      setBerhasil(true);
    } catch (err) {
      setGalat(err.message);
    } finally {
      setMenyimpan(false);
    }
  }

  if (memuat) return <section className="halaman"><p role="status">Memuat profil…</p></section>;

  if (!profil) {
    return (
      <section className="halaman prf">
        <h1>Profil Saya</h1>
        <div className="prf-kartu">
          <p className="pesan-galat" role="alert">{galatMuat || 'Profil tidak dapat dimuat.'}</p>
          <button type="button" className="tombol-sekunder" onClick={muat}>Coba lagi</button>
        </div>
      </section>
    );
  }

  const inisial = (profil.nama || '?').trim().charAt(0).toUpperCase();
  const pelanggan = profil.role === PERAN.PELANGGAN;

  return (
    <section className="halaman prf">
      <h1>Profil Saya</h1>

      <div className="prf-kartu prf-identitas">
        <span className="prf-avatar" aria-hidden="true">{inisial}</span>
        <div className="prf-identitas-teks">
          <p className="prf-nama">{profil.nama}</p>
          <p className="prf-email">{profil.email}</p>
          <p className="prf-lencana">
            <span className="det-lencana">{LABEL_PERAN[profil.role] || profil.role}</span>
            <span className={profil.email_terverifikasi ? 'det-status' : 'det-status det-status-habis'}>
              {profil.email_terverifikasi ? 'Email terverifikasi' : 'Email belum terverifikasi'}
            </span>
          </p>
        </div>
      </div>

      <form onSubmit={simpan} className="prf-kartu prf-form">
        <h2>{pelanggan ? 'Data penyewa' : 'Data diri'}</h2>
        {pelanggan && <p className="prf-bantu">Data ini otomatis dipakai saat Anda checkout dan saat serah-terima alat.</p>}

        <label>
          Nama lengkap
          <input
            type="text"
            name="nama"
            autoComplete="name"
            value={formulir.nama}
            onChange={(e) => ubah('nama', e.target.value)}
            minLength={2}
            required
          />
        </label>

        <label>
          Nomor telepon
          <input
            type="tel"
            name="nomor_telepon"
            inputMode="tel"
            autoComplete="tel"
            value={formulir.nomor_telepon}
            onChange={(e) => {
              e.target.setCustomValidity('');
              ubah('nomor_telepon', e.target.value);
            }}
            onInvalid={(e) => e.target.setCustomValidity(e.target.validity.valueMissing ? 'Nomor telepon wajib diisi.' : 'Gunakan format 08xx atau +628xx.')}
            placeholder="08123456789"
            pattern="(\+62|62|0)8[0-9]{7,13}"
            title="Format: 08xx atau +628xx"
            aria-describedby="prf-telepon-bantu"
            required
          />
          <small id="prf-telepon-bantu">Dipakai petugas untuk menghubungi Anda saat pengambilan dan pengembalian.</small>
        </label>

        {galat && (
          <p className="pesan-galat" role="alert">
            {galat}
          </p>
        )}

        <div className="prf-aksi">
          <p className="prf-berhasil" role="status">
            {berhasil && (
              <>
                <IkonCentang ukuran="sm" /> Profil berhasil diperbarui.
              </>
            )}
          </p>
          <button type="submit" className="tombol-utama" disabled={menyimpan || !berubah}>
            {menyimpan ? 'Menyimpan…' : 'Simpan perubahan'}
          </button>
        </div>
      </form>

      <p className="prf-catatan">
        Email dan peran tidak dapat diubah sendiri. Hubungi petugas bila perlu diubah.
      </p>

      {pelanggan && (
        <Link to="/pesanan-saya" className="prf-tautan">
          Lihat pesanan saya <IkonPanahKanan ukuran="sm" />
        </Link>
      )}
    </section>
  );
}
