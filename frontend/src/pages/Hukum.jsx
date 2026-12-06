import { Link } from 'react-router-dom';

/**
 * Halaman informasi hukum. Isinya merangkum aturan yang sudah ada di SRS (alur pembayaran 1x24 jam,
 * denda dan ganti rugi, keamanan data) agar sesuai dengan perilaku aplikasi.
 */
function Halaman({ judul, pembaruan, children }) {
  return (
    <article className="halaman hukum">
      <h1>{judul}</h1>
      <p className="catatan-kecil">Diperbarui {pembaruan}. Ringkasan untuk proyek UAS RPLM, belum ditinjau konsultan hukum.</p>
      {children}
      <p><Link to="/">Kembali ke beranda</Link></p>
    </article>
  );
}

export function SyaratKetentuan() {
  return (
    <Halaman judul="Syarat & Ketentuan" pembaruan="6 Desember 2026">
      <h2>1. Akun</h2>
      <p>Untuk menyewa, kamu perlu membuat akun dengan email yang aktif dan memverifikasinya. Jaga kerahasiaan kata sandimu; aktivitas dari akunmu menjadi tanggung jawabmu.</p>
      <h2>2. Pemesanan dan pembayaran</h2>
      <ul>
        <li>Stok dikunci begitu pesanan dibuat, selama menunggu pembayaran.</li>
        <li>Pembayaran dilakukan lewat penyedia pembayaran daring dalam batas 1×24 jam. Pesanan yang belum dibayar sampai batas itu dibatalkan otomatis dan stoknya dilepas.</li>
        <li>Pesanan dapat dibatalkan sebelum batas waktu pembayaran.</li>
      </ul>
      <h2>3. Serah-terima dan pengembalian</h2>
      <p>Petugas dan penyewa memeriksa kondisi serta kelengkapan alat lewat checklist saat penyerahan dan saat pengembalian. Alat harus dikembalikan pada tanggal selesai sewa.</p>
      <h2>4. Denda dan ganti rugi</h2>
      <ul>
        <li>Pengembalian yang terlambat dikenai denda sesuai tarif yang ditetapkan admin (per jam atau per hari).</li>
        <li>Alat yang rusak atau hilang dikenai biaya ganti rugi sesuai penilaian saat pengembalian.</li>
        <li>Rincian denda dan ganti rugi ditampilkan pada detail pesanan, dan dapat dibayar daring. Admin dapat menyesuaikan atau membebaskan denda pada kasus tertentu.</li>
      </ul>
      <h2>5. Perubahan ketentuan</h2>
      <p>Ketentuan ini dapat diperbarui. Versi terbaru selalu ada di halaman ini.</p>
    </Halaman>
  );
}

export function KebijakanPrivasi() {
  return (
    <Halaman judul="Kebijakan Privasi" pembaruan="6 Desember 2026">
      <h2>1. Data yang kami simpan</h2>
      <p>Nama, email, nomor telepon, riwayat pesanan, dan status pembayaran. Kami tidak menyimpan nomor kartu atau data rekening; pembayaran diproses langsung oleh penyedia pembayaran.</p>
      <h2>2. Untuk apa data dipakai</h2>
      <ul>
        <li>Memproses pesanan, serah-terima, dan pengembalian alat.</li>
        <li>Mengirim email verifikasi, pengaturan ulang kata sandi, dan pemberitahuan pesanan.</li>
        <li>Menyusun laporan transaksi untuk pengelola. Laporan tidak dibagikan ke pihak luar.</li>
      </ul>
      <h2>3. Keamanan</h2>
      <p>Kata sandi disimpan dalam bentuk terenkripsi (hash), dan komunikasi memakai koneksi aman (HTTPS). Hanya admin dan petugas yang berwenang yang dapat melihat data pesanan.</p>
      <h2>4. Hakmu</h2>
      <p>Kamu dapat melihat dan memperbarui profilmu kapan saja di halaman Profil. Untuk permintaan penghapusan data, hubungi kami lewat Bantuan & FAQ.</p>
    </Halaman>
  );
}
