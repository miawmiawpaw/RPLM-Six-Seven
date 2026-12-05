/**
 * Foto cadangan untuk paket sewa yang belum diberi foto_url: dipilih dari nama.
 * Foto alat satuan berasal dari ItemMedia (backend). Berkas ada di public/photos.
 */
export function fotoPaket(nama = '') {
  if (/solo|ultralight/i.test(nama)) return '/photos/carrier.jpg';
  return /\b2 orang|duo/i.test(nama) ? '/photos/tent2.jpg' : '/photos/tentfam.jpg';
}
