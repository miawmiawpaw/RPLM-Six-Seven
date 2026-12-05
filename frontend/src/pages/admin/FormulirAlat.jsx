import { useState } from 'react';
import { api } from '../../api/client';

/**
 * Formulir tambah/ubah alat — REQ-4.3.1.
 * Batas isian mengikuti skemaAlat di backend; backend tetap memvalidasi ulang.
 * Foto alat belum diunggah dari sini, dan status kondisi diubah lewat tabel.
 */
export default function FormulirAlat({ alat, kategori, onSelesai, onBatal }) {
  const [isi, setIsi] = useState(() => ({
    kode_barang: alat?.kode_barang ?? '',
    nama: alat?.nama ?? '',
    category_id: alat?.category_id ?? '',
    merk: alat?.merk ?? '',
    tarif_harian: alat?.tarif_harian ?? '',
    stok_fisik: alat?.stok_fisik ?? '',
    stok_minimum: alat?.stok_minimum ?? 1,
  }));
  const [galat, setGalat] = useState(null);
  const [menyimpan, setMenyimpan] = useState(false);

  const bidang = (nama) => ({
    name: nama,
    value: isi[nama],
    onChange: (e) => setIsi((s) => ({ ...s, [nama]: e.target.value })),
  });

  async function simpan(e) {
    e.preventDefault();
    setGalat(null);
    setMenyimpan(true);
    try {
      const data = { ...isi, merk: isi.merk.trim() || null };
      if (alat) await api.inventaris.ubahAlat(alat.item_id, data);
      else await api.inventaris.tambahAlat(data);
      onSelesai(alat ? `"${isi.nama}" diperbarui.` : `"${isi.nama}" ditambahkan.`);
    } catch (err) {
      setGalat(err.message);
      setMenyimpan(false);
    }
  }

  return (
    <form className="prf-kartu prf-form adm-form" onSubmit={simpan} aria-labelledby="adm-form-judul">
      <h2 id="adm-form-judul">{alat ? `Ubah ${alat.nama}` : 'Tambah alat'}</h2>

      <div className="adm-grid">
        <label>
          Kode barang
          <input type="text" {...bidang('kode_barang')} minLength={3} maxLength={30} required autoFocus spellCheck={false} placeholder="TND-004" />
        </label>
        <label>
          Nama alat
          <input type="text" {...bidang('nama')} minLength={2} maxLength={150} required />
        </label>
        <label>
          Kategori
          <select {...bidang('category_id')} required>
            <option value="">Pilih kategori</option>
            {kategori.map((k) => (
              <option key={k.category_id} value={k.category_id}>{k.nama}</option>
            ))}
          </select>
        </label>
        <label>
          Merek (opsional)
          <input type="text" {...bidang('merk')} maxLength={100} />
        </label>
        <label>
          Tarif per hari (Rp)
          <input type="number" inputMode="numeric" {...bidang('tarif_harian')} min="1" step="1" required />
        </label>
        <label>
          Stok fisik
          <input type="number" inputMode="numeric" {...bidang('stok_fisik')} min="0" step="1" required />
        </label>
        <label>
          Batas stok menipis
          <input type="number" inputMode="numeric" {...bidang('stok_minimum')} min="0" step="1" required />
        </label>
      </div>

      {galat && <p className="pesan-galat" role="alert">{galat}</p>}

      <div className="adm-aksi">
        <button type="button" className="tombol-sekunder" onClick={onBatal} disabled={menyimpan}>Batal</button>
        <button type="submit" className="tombol-utama" disabled={menyimpan}>
          {menyimpan ? 'Menyimpan…' : alat ? 'Simpan perubahan' : 'Tambah alat'}
        </button>
      </div>
    </form>
  );
}
