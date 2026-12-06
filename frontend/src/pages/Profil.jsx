import { useCallback, useEffect, useState } from 'react';
import { useCegahKeluar } from '../utils/cegahKeluar';
import { Link } from 'react-router-dom';
import { useAuth, LABEL_PERAN, PERAN } from '../context/AuthContext';
import { api } from '../api/client';
import Rangka from '../components/Rangka';
import { IkonCentang, IkonPanahKanan } from '../components/Ikon';

const KOLOM = ['nama', 'nomor_telepon', 'nomor_identitas', 'alamat'];
const ambilKolom = (p = {}) => Object.fromEntries(KOLOM.map((k) => [k, p[k] || '']));

/**
 * Profil pengguna — REQ-4.1.6.
 *
 * Inilah sumber data penyewa yang dipakai saat checkout: pelanggan mengisi sekali di
 * sini, lalu tidak diminta mengetik ulang. Kolom di sini harus sama dengan yang
 * diterima dan disimpan backend (PATCH /auth/me).
 */
export default function Profil() {
  const { perbaruiProfil } = useAuth();

  const [profil, setProfil] = useState(null);
  const [formulir, setFormulir] = useState(ambilKolom());
  const [tersimpan, setTersimpan] = useState(ambilKolom());
  const [memuat, setMemuat] = useState(true);
  const [galatMuat, setGalatMuat] = useState(null);
  const [galat, setGalat] = useState(null);
  const [berhasil, setBerhasil] = useState(false);
  const [menyimpan, setMenyimpan] = useState(false);
  useCegahKeluar(JSON.stringify(formulir) !== JSON.stringify(tersimpan));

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
        const nilai = ambilKolom(p);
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

  const berubah = KOLOM.some((k) => formulir[k] !== tersimpan[k]);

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
      const nilai = ambilKolom(baru);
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

  if (memuat) return <section className="halaman"><Rangka teks="Memuat profil…" /></section>;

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

        <label>
          Nomor identitas (KTP/KTM)
          <input
            type="text"
            name="nomor_identitas"
            autoComplete="off"
            spellCheck={false}
            maxLength={32}
            value={formulir.nomor_identitas}
            onChange={(e) => {
              e.target.setCustomValidity('');
              ubah('nomor_identitas', e.target.value);
            }}
            pattern="[A-Za-z0-9.\/ \-]*"
            onInvalid={(e) => e.target.setCustomValidity('Gunakan huruf, angka, spasi, titik, garis miring, atau strip.')}
            aria-describedby="prf-identitas-bantu"
          />
          <small id="prf-identitas-bantu">Opsional. Ditunjukkan saat pengambilan alat.</small>
        </label>

        <label>
          Alamat
          <textarea
            rows={3}
            name="alamat"
            autoComplete="street-address"
            maxLength={500}
            value={formulir.alamat}
            onChange={(e) => ubah('alamat', e.target.value)}
            aria-describedby="prf-alamat-bantu"
          />
          <small id="prf-alamat-bantu">Opsional.</small>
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
