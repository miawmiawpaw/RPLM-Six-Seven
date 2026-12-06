import { useEffect, useRef, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth, PERAN, LABEL_PERAN, BERANDA_PERAN } from '../context/AuthContext';
import { useKeranjang } from '../context/CartContext';
import logo from '../../assets/Rental Camping/Logo Mark.svg';
import logoTerbalik from '../../assets/Rental Camping/Logo Mark Reverse.svg';
import { IkonKeranjang, IkonPanahBawah } from '../components/Ikon';
import footerArtwork from '../../assets/Meadow Hills Footer Artwork.svg';
/**
 * Kerangka halaman: header, navigasi per peran, dan wadah konten.
 *
 * Menu disusun dari peran pengguna. Menyembunyikan menu yang tidak relevan
 * mengurangi kesalahan, tetapi bukan pengamanan — backend tetap menolak
 * permintaan yang tidak berhak.
 */

const PUBLIK = [
  { ke: '/katalog', label: 'Katalog Alat' },
  { ke: '/katalog?tab=paket', label: 'Paket Sewa' },
  { ke: '/#cara-sewa', label: 'Cara Sewa' },
  { ke: '/#bantuan', label: 'Bantuan' },
];

const MENU = {
  // Urutan sama dengan tamu; hanya "Cara Sewa" berganti jadi "Pesanan Saya" agar posisi menu tidak melompat setelah masuk.
  [PERAN.PELANGGAN]: [PUBLIK[0], PUBLIK[1], { ke: '/pesanan-saya', label: 'Pesanan Saya' }, PUBLIK[3]],
  [PERAN.PETUGAS]: [{ ke: '/petugas/tugas', label: 'Tugas' }],
  [PERAN.ADMIN]: [
    { ke: '/admin/dasbor', label: 'Dasbor' },
    { ke: '/admin/inventaris', label: 'Inventaris' },
    { ke: '/admin/pesanan', label: 'Pesanan' },
    { ke: '/admin/denda', label: 'Denda' },
    { ke: '/admin/laporan', label: 'Laporan' },
  ],
};

/** Katalog Alat dan Paket Sewa sama-sama di /katalog; yang membedakan hanya ?tab=paket. Tautan bagian (#) aktif saat bagiannya sedang di tengah layar beranda. */
function menuAktif(ke, { pathname, search }, bagian) {
  if (ke.includes('#')) return pathname === '/' && bagian === ke.split('#')[1];
  const [jalur, kueri = ''] = ke.split('?');
  const paket = new URLSearchParams(search).get('tab') === 'paket';
  if (jalur === '/katalog') {
    if (!(pathname === '/katalog' || pathname.startsWith('/katalog/'))) return false;
    return kueri ? pathname === '/katalog' && paket : !(pathname === '/katalog' && paket);
  }
  return pathname === jalur || pathname.startsWith(`${jalur}/`);
}

/** Menu akun: avatar membuka Profil dan Keluar. Esc atau klik di luar menutupnya. */
function MenuAkun({ pengguna, peran, onKeluar }) {
  const [buka, setBuka] = useState(false);
  const wadah = useRef(null);
  const tombol = useRef(null);
  const { pathname } = useLocation();

  useEffect(() => setBuka(false), [pathname]);

  useEffect(() => {
    if (!buka) return undefined;
    const klikLuar = (e) => {
      if (!wadah.current?.contains(e.target)) setBuka(false);
    };
    const tekan = (e) => {
      if (e.key !== 'Escape') return;
      setBuka(false);
      tombol.current?.focus();
    };
    document.addEventListener('pointerdown', klikLuar);
    document.addEventListener('keydown', tekan);
    return () => {
      document.removeEventListener('pointerdown', klikLuar);
      document.removeEventListener('keydown', tekan);
    };
  }, [buka]);

  const inisial = (pengguna?.nama || '?').trim().charAt(0).toUpperCase();

  return (
    <div className="akun-menu" ref={wadah}>
      <button ref={tombol} type="button" className="akun-tombol" aria-expanded={buka} aria-controls="menu-akun" onClick={() => setBuka((v) => !v)}>
        <span className="avatar" aria-hidden="true">{inisial}</span>
        <span className="sr-only">Menu akun {pengguna?.nama}</span>
        <IkonPanahBawah ukuran="sm" />
      </button>
      {buka && (
        <div id="menu-akun" className="akun-panel">
          <div className="akun-info">
            <strong>{pengguna?.nama}</strong>
            <small>{LABEL_PERAN[peran]}</small>
          </div>
          <Link to="/profil">Profil</Link>
          <button type="button" onClick={onKeluar}>Keluar</button>
        </div>
      )}
    </div>
  );
}

export default function TataLetak() {
  const { pengguna, masukAkun, peran, keluar } = useAuth();
  const { totalItem } = useKeranjang();
  const navigate = useNavigate();
  const lokasi = useLocation();
  const [terbuka, setTerbuka] = useState(false);
  const [bagian, setBagian] = useState('');
  const tombolMenu = useRef(null);
  const kontenRef = useRef(null);
  const pertama = useRef(true);

  const menu = masukAkun ? MENU[peran] || [] : PUBLIK;
  // Admin dan petugas sedang bekerja: footer pemasaran diganti baris hak cipta ringkas.
  // Admin dan petugas membuka logo ke halaman kerjanya, bukan ke beranda pemasaran.
  const merekKe = masukAkun && (peran === PERAN.ADMIN || peran === PERAN.PETUGAS) ? BERANDA_PERAN[peran] : '/';
  const operasional = masukAkun && (peran === PERAN.ADMIN || peran === PERAN.PETUGAS);

  // Pindah halaman: tutup menu mobile, lalu gulir ke bagian (#hash) atau ke atas.
  useEffect(() => {
    setTerbuka(false);
    if (!lokasi.hash) {
      window.scrollTo({ top: 0, behavior: 'instant' });
      // Pembaca layar dan keyboard dipindah ke konten baru; lewati muat pertama agar fokus tidak merebut halaman.
      if (!pertama.current) kontenRef.current?.focus({ preventScroll: true });
      pertama.current = false;
      return undefined;
    }
    pertama.current = false;
    // Tinggi halaman berubah saat data termuat sehingga bagian bergeser: gulir ulang setiap ukuran berubah,
    // berhenti begitu pengguna menyentuh halaman atau setelah 6 detik.
    const id = decodeURIComponent(lokasi.hash.slice(1));
    const gulir = () => document.getElementById(id)?.scrollIntoView({ behavior: 'instant' });
    gulir();
    const amati = new ResizeObserver(gulir);
    amati.observe(document.body);
    const henti = () => amati.disconnect();
    const batas = setTimeout(henti, 6000);
    const pemicu = ['wheel', 'touchstart', 'keydown', 'pointerdown'];
    pemicu.forEach((e) => window.addEventListener(e, henti, { once: true, passive: true }));
    return () => {
      clearTimeout(batas);
      amati.disconnect();
      pemicu.forEach((e) => window.removeEventListener(e, henti));
    };
  }, [lokasi.pathname, lokasi.hash]);

  useEffect(() => {
    if (!terbuka) return undefined;
    const tutupDenganEsc = (e) => {
      if (e.key !== 'Escape') return;
      setTerbuka(false);
      tombolMenu.current?.focus();
    };
    const lebar = window.matchMedia('(min-width: 1025px)');
    const tutupBilaLebar = () => lebar.matches && setTerbuka(false);
    document.addEventListener('keydown', tutupDenganEsc);
    lebar.addEventListener('change', tutupBilaLebar);
    // Halaman di belakang menu tidak ikut tergulir.
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', tutupDenganEsc);
      lebar.removeEventListener('change', tutupBilaLebar);
      document.body.style.overflow = '';
    };
  }, [terbuka]);

  // Tabel menjadi kartu di HP (CSS memakai data-label): isi labelnya dari <th> setiap kali DOM berubah.
  useEffect(() => {
    let jadwal = 0;
    const beri = () => document.querySelectorAll('table.tabel').forEach((tb) => {
      const kepala = [...tb.querySelectorAll('thead th')].map((th) => th.textContent.trim());
      tb.querySelectorAll('tbody tr').forEach((tr) => [...tr.children].forEach((td, i) => {
        if (kepala[i] && td.dataset.label !== kepala[i]) td.dataset.label = kepala[i];
      }));
    });
    const pengamat = new MutationObserver(() => { cancelAnimationFrame(jadwal); jadwal = requestAnimationFrame(beri); });
    pengamat.observe(document.body, { childList: true, subtree: true });
    beri();
    return () => { pengamat.disconnect(); cancelAnimationFrame(jadwal); };
  }, []);

  // Penanda aktif untuk tautan bagian (#cara-sewa, #bantuan) di beranda.
  useEffect(() => {
    setBagian('');
    if (lokasi.pathname !== '/') return undefined;
    const elemen = ['cara-sewa', 'bantuan'].map((id) => document.getElementById(id)).filter(Boolean);
    if (!elemen.length) return undefined;
    const pengamat = new IntersectionObserver(
      (daftar) => daftar.forEach((e) => (e.isIntersecting ? setBagian(e.target.id) : setBagian((s) => (s === e.target.id ? '' : s)))),
      { rootMargin: '-35% 0px -55% 0px' },
    );
    elemen.forEach((el) => pengamat.observe(el));
    return () => pengamat.disconnect();
  }, [lokasi.pathname]);

  async function tanganiKeluar() {
    await keluar();
    navigate('/', { replace: true });
  }

  const akun = masukAkun ? (
    <>
      <Link to="/profil" className="nama-pengguna" title="Profil saya">
        <span className="avatar" aria-hidden="true">{(pengguna?.nama || '?').trim().charAt(0).toUpperCase()}</span>
        <span>{pengguna?.nama}</span>
      </Link>
      <button type="button" onClick={tanganiKeluar} className="tombol-kecil">Keluar</button>
    </>
  ) : (
    <Link to="/masuk" className="tombol-kecil">Masuk</Link>
  );

  return (
    <div className="tata-letak">
      <a href="#konten" className="lompat">Lewati ke konten</a>
      <header className="header">
        <Link to={merekKe} className="merek"><img src={logo} alt="" width="41" height="32" /><strong translate="no">Rental Camping</strong></Link>
        <nav id="navigasi-utama" className={['navigasi', terbuka && 'terbuka', menu.length < 2 && 'navigasi-tunggal'].filter(Boolean).join(' ')} aria-label="Navigasi utama" onClick={(e) => e.target.closest('a') && setTerbuka(false)}>
          {menu.map((m) => (
            <Link key={m.ke} to={m.ke} className="tautan" aria-current={menuAktif(m.ke, lokasi, bagian) ? (m.ke.includes('#') ? 'location' : 'page') : undefined}>{m.label}</Link>
          ))}
          <div className="nav-akun">{akun}</div>
        </nav>
        <div className="aksi-header">
          <span className="sr-only" role="status" aria-live="polite">{totalItem > 0 ? `Keranjang berisi ${totalItem} item.` : ''}</span>
          {(!masukAkun || peran === PERAN.PELANGGAN) && (
            <Link to="/keranjang" className="tautan-keranjang" aria-label={totalItem > 0 ? `Keranjang, ${totalItem} item` : 'Keranjang'}>
              <IkonKeranjang />{totalItem > 0 && <span key={totalItem} className="lencana">{totalItem}</span>}
            </Link>
          )}
          <div className="aksi-akun">
            {masukAkun ? <MenuAkun pengguna={pengguna} peran={peran} onKeluar={tanganiKeluar} /> : <Link to="/masuk" className="tombol-kecil">Masuk</Link>}
          </div>
          <button ref={tombolMenu} type="button" className="tombol-menu" aria-expanded={terbuka} aria-controls="navigasi-utama" aria-label={terbuka ? 'Tutup menu' : 'Buka menu'} onClick={() => setTerbuka((v) => !v)}>
            <span className="ikon-burger" aria-hidden="true"><i /><i /><i /></span>
          </button>
        </div>
      </header>
      {terbuka && <div className="nav-overlay" onClick={() => setTerbuka(false)} aria-hidden="true" />}
      <main id="konten" ref={kontenRef} tabIndex={-1} className="konten">
        {lokasi.state?.pesan && lokasi.pathname !== '/masuk' && <div className="halaman halaman-pesan"><p className="pesan-info" role="status">{lokasi.state.pesan}</p></div>}
        <div key={lokasi.pathname} className="transisi-halaman"><Outlet /></div>
      </main>
      {operasional ? <footer className="footer"><img src={logo} alt="" /><p>© 2026 Rental Camping Indonesia</p></footer> : <footer className="meadow-footer" aria-label="Tentang Rental Camping"><img className="meadow-footer-art" src={footerArtwork} alt="" /><div className="meadow-footer-content"><div className="meadow-footer-cta"><h2>Saatnya melangkah lebih jauh.</h2><p className="meadow-footer-accent">Cerita baik menunggu di luar sana.</p><p>Siapkan perlengkapanmu. Sisanya, biarkan alam yang bercerita.</p><Link to="/katalog" className="tombol-utama">Mulai Sewa</Link></div><div className="meadow-footer-divider" /><div className="meadow-footer-main"><div className="meadow-footer-brand"><div><img src={logoTerbalik} alt="" /><strong>Rental Camping</strong></div><p>Penyedia perlengkapan outdoor untuk perjalanan yang lebih nyaman dan berkesan.</p></div><FooterLinks title="JELAJAHI" links={[["Katalog Alat", "/katalog"], ["Paket Sewa", "/#paket"], ["Cara Sewa", "/#cara-sewa"]]} /><FooterLinks title="INFORMASI" links={[["Syarat & Ketentuan", "/syarat-ketentuan"], ["Kebijakan Privasi", "/kebijakan-privasi"], ["Bantuan & FAQ", "/#bantuan"]]} /><FooterLinks title="HUBUNGI KAMI" links={[["Bantuan & FAQ", "/#bantuan"], ["+62 812-3456-7890", "tel:+6281234567890"], ["Yogyakarta, Indonesia", "#"]]} /></div><div className="meadow-footer-divider" /><p className="meadow-footer-copyright">© 2026 Rental Camping Indonesia. Hak Cipta Dilindungi.</p></div></footer>}
    </div>
  );
}

function FooterLinks({ title, links }) { return <div className="meadow-footer-links"><strong>{title}</strong>{links.map(([label, to]) => to === '#' ? <span key={label}>{label}</span> : <Link key={label} to={to}>{label}</Link>)}</div>; }
