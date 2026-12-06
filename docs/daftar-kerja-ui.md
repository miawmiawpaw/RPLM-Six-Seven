# Daftar Kerja UI/Frontend

Diurutkan menurut dampak ke demo/pengumpulan UAS, lalu risiko, lalu usaha. Status per 6 Desember 2026.

## P0 — Wajib sebelum demo
| # | Pekerjaan | Status |
|---|---|---|
| 1 | Uji alur nyata dengan backend (bukan mock): daftar, verifikasi email, sewa, bayar, serah-terima, denda | Belum (butuh `npm run migrate` + kunci email/Midtrans dari tim) |
| 2 | Halaman Syarat & Ketentuan dan Kebijakan Privasi (tautan footer) | Selesai, isi merangkum SRS; perlu ditinjau tim |
| 3 | Sapuan visual halaman Petugas dan admin di HP/desktop setelah restyle | Selesai untuk overflow 320px; tinjauan visual manual tetap disarankan |

## P1 — Perilaku dan aksesibilitas (best practice)
| # | Pekerjaan | Status |
|---|---|---|
| 4 | Fokus dipindah ke konten saat pindah rute (WCAG 2.4.3) | Selesai |
| 5 | Notifikasi saat dialihkan karena salah peran | Selesai |
| 6 | Scroll ke bagian `#hash` memakai ResizeObserver, bukan timer tetap | Selesai |
| 7 | `100vh` → `100dvh` (bilah alamat browser HP) | Selesai |
| 8 | Pencarian Inventaris di-debounce 350 ms | Selesai |
| 9 | Peringatan keluar dari formulir yang belum disimpan (Alat, Paket, Profil) | Selesai (tab, tautan dalam aplikasi; tombol Kembali browser belum dicegat) |
| 10 | Skeleton loading menggantikan teks "Memuat…" | Selesai (komponen `Rangka`) |

## P2 — Brand dan polish
| # | Pekerjaan | Status |
|---|---|---|
| 11 | Logo baru, favicon SVG, apple-touch-icon 180 px | Selesai |
| 12 | Ikon PNG 192/512 + manifest, gambar OG 1200×630 | Selesai (manifest, ikon 192/512, og-image.png; og:image masih path relatif, ganti ke URL absolut saat domain produksi ada) |
| 13 | Gabungkan keluarga tombol (`.landing-button`, `.det-aksi`, `.auth-tombol`) ke tombol utama | Selesai (`.tombol-besar`, `.tombol-lebar`; hover kini hijau tua) |
| 14 | Skala jarak (spacing token) | Ditunda: perubahan luas, risiko regresi lebih besar daripada manfaat sebelum UAS |
| 15 | Uji landscape dan tablet | Selesai (768px, 812×375 landscape, 1026px admin) |

## Di luar UI
Pencabutan token, penyimpanan unggahan file, integrasi API dosen, dan uji email/Midtrans asli.
