import { useEffect } from 'react';

/**
 * Minta konfirmasi bila pengguna menutup tab atau menekan tautan di dalam aplikasi saat formulir
 * masih berisi perubahan yang belum disimpan.
 * shortcut: tombol Kembali browser tidak dicegat (BrowserRouter tidak punya blocker); upgrade ke data router bila perlu.
 */
export function useCegahKeluar(kotor, pesan = 'Perubahan belum disimpan. Tinggalkan halaman ini?') {
  useEffect(() => {
    if (!kotor) return undefined;
    const tutup = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    const klik = (e) => {
      const a = e.target.closest?.('a[href]');
      if (a && !a.target && a.origin === window.location.origin && !window.confirm(pesan)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', tutup);
    document.addEventListener('click', klik, true);
    return () => {
      window.removeEventListener('beforeunload', tutup);
      document.removeEventListener('click', klik, true);
    };
  }, [kotor, pesan]);
}
