import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { Bidang } from '../components/KerangkaAuth';

/** Tujuan tautan di email verifikasi: /verifikasi-email?token=… — REQ-4.1.2. */
export default function VerifikasiEmail() {
  const [parameter] = useSearchParams();
  const token = parameter.get('token');
  const [status, setStatus] = useState(token ? 'memuat' : 'galat');
  const [pesan, setPesan] = useState(token ? '' : 'Tautan verifikasi tidak lengkap.');
  const sudahDikirim = useRef(false);

  const [email, setEmail] = useState('');
  const [mengirimUlang, setMengirimUlang] = useState(false);
  const [hasilKirimUlang, setHasilKirimUlang] = useState(null);
  const [galatKirimUlang, setGalatKirimUlang] = useState(null);

  useEffect(() => {
    if (!token || sudahDikirim.current) return;
    sudahDikirim.current = true; // StrictMode menjalankan efek dua kali; token cukup diverifikasi sekali.
    api.auth
      .verifikasiEmail(token)
      .then(() => setStatus('sukses'))
      .catch((err) => { setStatus('galat'); setPesan(err.message); });
  }, [token]);

  async function kirimUlang(e) {
    e.preventDefault();
    if (mengirimUlang) return;
    setGalatKirimUlang(null);
    setMengirimUlang(true);
    try {
      await api.auth.kirimUlangVerifikasi(email);
      setHasilKirimUlang('Jika akun belum terverifikasi, email verifikasi baru sudah dikirim.');
    } catch (err) {
      setGalatKirimUlang(err.message);
    } finally {
      setMengirimUlang(false);
    }
  }

  return (
    <section className="halaman halaman-sempit">
      <h1>Verifikasi email</h1>
      {status === 'memuat' && <p role="status">Memverifikasi…</p>}
      {status === 'sukses' && <p className="pesan-sukses" role="status">Email berhasil diverifikasi. Akun Anda sudah dapat dipakai.</p>}
      {status === 'galat' && <p className="pesan-galat" role="alert">{pesan}</p>}

      {status === 'galat' && (hasilKirimUlang ? (
        <p className="pesan-sukses" role="status">{hasilKirimUlang}</p>
      ) : (
        <form onSubmit={kirimUlang} className="auth-form">
          <p className="pesan-info">Tautan kedaluwarsa atau hilang? Minta email verifikasi baru.</p>
          <Bidang label="Email">
            <input
              className="auth-input"
              type="email"
              name="email"
              spellCheck={false}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              placeholder="nama@email.com"
              required
            />
          </Bidang>
          {galatKirimUlang && <p className="pesan-galat" role="alert">{galatKirimUlang}</p>}
          <button type="submit" className="tombol-sekunder" disabled={mengirimUlang}>
            {mengirimUlang ? 'Mengirim…' : 'Kirim ulang email verifikasi'}
          </button>
        </form>
      ))}

      <Link to="/masuk" className="tombol-utama">Masuk</Link>
    </section>
  );
}
