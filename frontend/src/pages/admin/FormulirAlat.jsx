import { useEffect, useRef, useState } from 'react';
import { useCegahKeluar } from '../../utils/cegahKeluar';
import { api } from '../../api/client';
import { bisaDimuat } from '../../utils/gambar';

/**
 * Formulir tambah/ubah alat — REQ-4.3.1.
 * Batas isian mengikuti skemaAlat di backend; backend tetap memvalidasi ulang.
 * Foto ditambahkan lewat URL setelah alat tersimpan; status kondisi diubah lewat tabel.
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
  const awal = useRef(JSON.stringify(isi));
  useCegahKeluar(JSON.stringify(isi) !== awal.current);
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
    <>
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

      {!alat && <p className="prf-bantu">Foto bisa ditambahkan setelah alat disimpan, lewat tombol Ubah.</p>}
      {galat && <p className="pesan-galat" role="alert">{galat}</p>}

      <div className="adm-aksi">
        <button type="button" className="tombol-sekunder" onClick={onBatal} disabled={menyimpan}>Batal</button>
        <button type="submit" className="tombol-utama" disabled={menyimpan}>
          {menyimpan ? 'Menyimpan…' : alat ? 'Simpan perubahan' : 'Tambah alat'}
        </button>
      </div>
    </form>
    {alat && <FotoAlat itemId={alat.item_id} nama={alat.nama} />}
    </>
  );
}

/** Foto alat lewat URL — REQ-4.3.1. Unggah berkas menunggu object storage (ADR-13). */
function FotoAlat({ itemId, nama }) {
  const [media, setMedia] = useState([]);
  const [url, setUrl] = useState('');
  const [galat, setGalat] = useState(null);
  const [proses, setProses] = useState(false);

  async function jalankan(aksi) {
    setGalat(null);
    setProses(true);
    try {
      await aksi?.();
      setMedia((await api.media.daftar(itemId)).data);
    } catch (err) {
      setGalat(err.message);
    } finally {
      setProses(false);
    }
  }

  useEffect(() => {
    jalankan();
  }, [itemId]);

  function tambah(e) {
    e.preventDefault();
    jalankan(async () => {
      await bisaDimuat(url.trim());
      await api.media.tambah(itemId, { url: url.trim(), tipe: 'FOTO' });
      setUrl('');
    });
  }

  const foto = media.filter((m) => m.tipe === 'FOTO');

  return (
    <form className="prf-kartu prf-form adm-form" onSubmit={tambah} aria-label={`Foto ${nama}`}>
      <h2>Foto alat</h2>
      <p className="prf-bantu">Foto pertama tampil di katalog. Perubahan foto langsung tersimpan.</p>

      {foto.length > 0 && (
        <ul className="adm-foto">
          {foto.map((m, i) => (
            <li key={m.media_id}>
              <img src={m.url} alt={`Foto ${i + 1} ${nama}`} width="120" height="80" />
              {i > 0 && (
                <button
                  type="button"
                  className="tombol-kecil"
                  disabled={proses}
                  onClick={() => jalankan(() => api.media.ubahUrutan(itemId, [m.media_id, ...media.filter((x) => x.media_id !== m.media_id).map((x) => x.media_id)]))}
                  aria-label={`Jadikan foto ${i + 1} sebagai foto utama`}
                >
                  Jadikan utama
                </button>
              )}
              <button
                type="button"
                className="tombol-hapus"
                disabled={proses}
                onClick={() => window.confirm(`Hapus foto ${i + 1}?`) && jalankan(() => api.media.hapus(m.media_id))}
                aria-label={`Hapus foto ${i + 1}`}
              >
                Hapus
              </button>
            </li>
          ))}
        </ul>
      )}

      <label>
        URL foto
        <input type="url" name="url_foto" value={url} onChange={(e) => setUrl(e.target.value)} maxLength={500} placeholder="https://…/foto.jpg" required />
      </label>

      {galat && <p className="pesan-galat" role="alert">{galat}</p>}

      <div className="adm-aksi">
        <button type="submit" className="tombol-utama" disabled={proses}>
          {proses ? 'Memproses…' : 'Tambah foto'}
        </button>
      </div>
    </form>
  );
}
