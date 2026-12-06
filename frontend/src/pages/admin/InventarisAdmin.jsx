import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import { rupiah } from '../../utils/format';
import FormulirAlat from './FormulirAlat';
import PaketAdmin from './PaketAdmin';
import Rangka from '../../components/Rangka';
import RiwayatAlat from './RiwayatAlat';

/**
 * Inventaris — REQ-4.3.1 .. REQ-4.3.9.
 *
 * Catatan tentang penghapusan: tombol hapus melakukan SOFT DELETE — alat tidak
 * dihapus dari basis data, hanya ditandai tidak aktif (ADR-05), karena alat yang
 * pernah disewa terhubung ke riwayat pesanan yang tidak boleh rusak. Karena itu alat
 * nonaktif bisa ditampilkan dan diaktifkan lagi.
 */
const STATUS_KONDISI = ['TERSEDIA', 'SEDANG_DISEWA', 'RUSAK', 'HILANG'];

export default function InventarisAdmin() {
  const [items, setItems] = useState([]);
  const [kategori, setKategori] = useState([]);
  const [meta, setMeta] = useState({ total: 0, batas: 20 });
  const [cari, setCari] = useState('');
  const [ketik, setKetik] = useState('');
  const [saringKategori, setSaringKategori] = useState('');
  const [tampilNonaktif, setTampilNonaktif] = useState(false);
  const [halaman, setHalaman] = useState(1);
  const [memuat, setMemuat] = useState(true);
  const [galat, setGalat] = useState(null);
  const [pesan, setPesan] = useState(null);
  const [sedangUbah, setSedangUbah] = useState(null);
  // null = formulir tertutup, {} = tambah alat, { alat } = ubah alat.
  const [formulir, setFormulir] = useState(null);
  const [riwayat, setRiwayat] = useState(null);

  const muat = useCallback(async () => {
    setMemuat(true);
    setGalat(null);
    try {
      const [hasilAlat, hasilKategori] = await Promise.all([
        api.inventaris.alat({ q: cari, kategori: saringKategori, sertakan_nonaktif: String(tampilNonaktif), halaman }),
        api.katalog.kategori(),
      ]);
      // Halaman terakhir bisa kosong setelah alat dinonaktifkan: mundur satu halaman.
      if (hasilAlat.data.length === 0 && halaman > 1) setHalaman(halaman - 1);
      setItems(hasilAlat.data);
      setMeta(hasilAlat.meta || { total: hasilAlat.data.length, batas: hasilAlat.data.length || 20 });
      setKategori(hasilKategori.data);
    } catch (err) {
      setGalat(err.message);
    } finally {
      setMemuat(false);
    }
  }, [cari, saringKategori, tampilNonaktif, halaman]);

  const jumlahHalaman = Math.max(1, Math.ceil(meta.total / (meta.batas || 20)));

  useEffect(() => {
    muat();
  }, [muat]);

  // Cari setelah berhenti mengetik, bukan setiap huruf.
  useEffect(() => {
    const t = setTimeout(() => { setCari(ketik); setHalaman(1); }, 350);
    return () => clearTimeout(t);
  }, [ketik]);

  async function ubahKondisi(itemId, statusBaru) {
    setPesan(null);
    try {
      await api.inventaris.ubahKondisi(itemId, statusBaru);
      setPesan({ jenis: 'sukses', teks: 'Kondisi alat diperbarui.' });
      await muat();
    } catch (err) {
      setPesan({ jenis: 'galat', teks: err.message });
    }
  }

  async function tambahUnit(itemId) {
    setPesan(null);
    try {
      // Penambahan unit harus melewati jalur resmi agar audit tercatat (ADR-07).
      const alat = items.find((a) => a.item_id === itemId);
      await api.inventaris.ubahAlat(itemId, { stok_fisik: Number(alat.stok_fisik) + 1 });
      setPesan({ jenis: 'sukses', teks: 'Satu unit ditambahkan.' });
      await muat();
    } catch (err) {
      setPesan({ jenis: 'galat', teks: err.message });
    }
  }

  async function nonaktifkan(itemId, nama) {
    const yakin = window.confirm(
      `Nonaktifkan "${nama}"? Alat tidak akan muncul di katalog, tetapi riwayat pesanannya tetap utuh.`
    );
    if (!yakin) return;

    setPesan(null);
    try {
      await api.inventaris.hapusAlat(itemId);
      setPesan({ jenis: 'sukses', teks: `"${nama}" dinonaktifkan.` });
      await muat();
    } catch (err) {
      setPesan({ jenis: 'galat', teks: err.message });
    }
  }

  async function aktifkan(itemId, nama) {
    setPesan(null);
    try {
      await api.inventaris.ubahAlat(itemId, { is_aktif: true });
      setPesan({ jenis: 'sukses', teks: `"${nama}" diaktifkan lagi.` });
      await muat();
    } catch (err) {
      setPesan({ jenis: 'galat', teks: err.message });
    }
  }

  return (
    <section className="halaman">
      <div className="kepala-detail">
        <h1>Inventaris</h1>
        <div className="adm-aksi">
          <button type="button" className="tombol-sekunder" onClick={muat}>
            Muat ulang
          </button>
          <button type="button" className="tombol-utama" onClick={() => { setPesan(null); setFormulir({}); }}>
            Tambah alat
          </button>
        </div>
      </div>

      {formulir && (
        <FormulirAlat
          key={formulir.alat?.item_id ?? 'baru'}
          alat={formulir.alat}
          kategori={kategori}
          onBatal={() => setFormulir(null)}
          onSelesai={(teks) => {
            setFormulir(null);
            setPesan({ jenis: 'sukses', teks });
            muat();
          }}
        />
      )}

      {riwayat && <RiwayatAlat key={riwayat.item_id} alat={riwayat} onTutup={() => setRiwayat(null)} />}

      <div className="baris-filter">
        <label>
          Cari
          <input
            type="search"
            value={ketik}
            onChange={(e) => setKetik(e.target.value)}
            placeholder="Nama atau kode barang…"
          />
        </label>
        <label>
          Kategori
          <select value={saringKategori} onChange={(e) => { setSaringKategori(e.target.value); setHalaman(1); }}>
            <option value="">Semua kategori</option>
            {kategori.map((k) => (
              <option key={k.category_id} value={k.category_id}>
                {k.nama}
              </option>
            ))}
          </select>
        </label>
        <label className="adm-centang">
          <input type="checkbox" checked={tampilNonaktif} onChange={(e) => { setTampilNonaktif(e.target.checked); setHalaman(1); }} />
          Tampilkan alat nonaktif
        </label>
      </div>

      {pesan && (
        <p className={pesan.jenis === 'galat' ? 'pesan-galat' : 'pesan-sukses'} role="alert">
          {pesan.teks}
        </p>
      )}

      {memuat && <Rangka teks="Memuat inventaris…" />}
      {galat && <p className="pesan-galat" role="alert">{galat}</p>}

      {!memuat && !galat && items.length === 0 && (
        <p className="pesan-kosong">Tidak ada alat yang cocok.</p>
      )}

      {items.length > 0 && (
        <div className="adm-gulir">
        <table className="tabel">
          <thead>
            <tr>
              <th>Kode</th>
              <th>Nama</th>
              <th>Kategori</th>
              <th>Tarif / hari</th>
              <th>Stok fisik</th>
              <th>Kondisi</th>
              <th>Aksi</th>
            </tr>
          </thead>
          <tbody>
            {items.map((a) => {
              const menipis = Number(a.stok_fisik) <= Number(a.stok_minimum ?? 1);
              return (
                <tr key={a.item_id} className={menipis ? 'baris-perhatian' : ''}>
                  <td>{a.kode_barang}</td>
                  <td>
                    {a.nama}
                    {!a.is_aktif && <span className="det-lencana">Nonaktif</span>}
                    {a.merk && <span className="catatan-kecil"> · {a.merk}</span>}
                  </td>
                  <td>{a.kategori}</td>
                  <td>{rupiah(a.tarif_harian)}</td>
                  <td>
                    {a.stok_fisik}
                    {menipis && <span className="tanda-perhatian" title="Stok menipis">!</span>}
                  </td>
                  <td>
                    {sedangUbah === a.item_id ? (
                      <select
                        defaultValue={a.status_kondisi}
                        onChange={(e) => {
                          ubahKondisi(a.item_id, e.target.value);
                          setSedangUbah(null);
                        }}
                        onBlur={() => setSedangUbah(null)}
                        aria-label={`Ubah kondisi ${a.nama}`}
                      >
                        {STATUS_KONDISI.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <button
                        type="button"
                        className="tautan-kondisi"
                        onClick={() => setSedangUbah(a.item_id)}
                        title="Klik untuk mengubah kondisi"
                      >
                        {a.status_kondisi}
                      </button>
                    )}
                  </td>
                  <td className="sel-aksi">
                    <button type="button" className="tombol-kecil" onClick={() => { setPesan(null); setFormulir({ alat: a }); }} aria-label={`Ubah ${a.nama}`}>
                      Ubah
                    </button>
                    <button type="button" className="tombol-kecil" onClick={() => setRiwayat(a)} aria-label={`Riwayat sewa ${a.nama}`}>
                      Riwayat
                    </button>
                    <button
                      type="button"
                      className="tombol-kecil"
                      onClick={() => tambahUnit(a.item_id)}
                      title="Menambah satu unit fisik"
                    >
                      +1 unit
                    </button>
                    {a.is_aktif ? (
                      <button type="button" className="tombol-hapus" onClick={() => nonaktifkan(a.item_id, a.nama)}>
                        Nonaktifkan
                      </button>
                    ) : (
                      <button type="button" className="tombol-kecil" onClick={() => aktifkan(a.item_id, a.nama)} aria-label={`Aktifkan ${a.nama}`}>
                        Aktifkan
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
      )}

      <p className="catatan-kecil">
        Menampilkan {items.length} dari {meta.total} alat. Alat nonaktif tidak tampil di katalog.
      </p>

      {jumlahHalaman > 1 && (
        <nav className="adm-halaman" aria-label="Halaman inventaris">
          <button type="button" className="tombol-sekunder" onClick={() => setHalaman(halaman - 1)} disabled={halaman <= 1 || memuat}>
            Sebelumnya
          </button>
          <span>Halaman {halaman} dari {jumlahHalaman}</span>
          <button type="button" className="tombol-sekunder" onClick={() => setHalaman(halaman + 1)} disabled={halaman >= jumlahHalaman || memuat}>
            Berikutnya
          </button>
        </nav>
      )}

      <PaketAdmin />

    </section>
  );
}
