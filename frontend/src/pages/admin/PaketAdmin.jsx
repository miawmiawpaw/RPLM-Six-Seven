import { useCallback, useEffect, useRef, useState } from 'react';
import { useCegahKeluar } from '../../utils/cegahKeluar';
import { api } from '../../api/client';
import { rupiah } from '../../utils/format';
import { bisaDimuat } from '../../utils/gambar';
import Rangka from '../../components/Rangka';
import { IkonSampah, IkonTambah } from '../../components/Ikon';

// API membatasi 100 baris per permintaan; pilihan komponen harus memuat semua alat aktif.
async function semuaAlatAktif() {
  const daftar = [];
  for (let halaman = 1; ; halaman += 1) {
    const hasil = await api.inventaris.alat({ sertakan_nonaktif: 'false', batas: 100, halaman });
    daftar.push(...hasil.data);
    if (hasil.data.length === 0 || daftar.length >= (hasil.meta?.total ?? daftar.length)) return daftar;
  }
}

/**
 * Paket sewa (bundle) — REQ-4.3.5 (rakit paket) dan REQ-4.3.6 (harga khusus).
 * `alat` adalah daftar alat aktif yang boleh menjadi komponen.
 */
export default function PaketAdmin() {
  const [paket, setPaket] = useState([]);
  const [alat, setAlat] = useState([]);
  const [memuat, setMemuat] = useState(true);
  const [galat, setGalat] = useState(null);
  const [pesan, setPesan] = useState(null);
  // null = formulir tertutup, {} = paket baru, { paket } = ubah paket.
  const [formulir, setFormulir] = useState(null);

  const muat = useCallback(async () => {
    setGalat(null);
    try {
      const [hasil, daftarAlat] = await Promise.all([api.inventaris.bundle(), semuaAlatAktif()]);
      setPaket(hasil.data);
      setAlat(daftarAlat);
    } catch (err) {
      setGalat(err.message);
    } finally {
      setMemuat(false);
    }
  }, []);

  useEffect(() => {
    muat();
  }, [muat]);

  async function ubahAktif(p) {
    if (p.is_aktif && !window.confirm(`Nonaktifkan "${p.nama}"? Paket tidak akan muncul di katalog.`)) return;
    setPesan(null);
    try {
      await api.inventaris.ubahBundle(p.bundle_id, { is_aktif: !p.is_aktif });
      setPesan({ jenis: 'sukses', teks: `"${p.nama}" ${p.is_aktif ? 'dinonaktifkan' : 'diaktifkan'}.` });
      await muat();
    } catch (err) {
      setPesan({ jenis: 'galat', teks: err.message });
    }
  }

  // Formulir mengambil daftar alat terbaru: alat bisa saja baru ditambahkan di tabel atas.
  function buka(isi) {
    setPesan(null);
    muat();
    setFormulir(isi);
  }

  return (
    <section className="adm-paket" aria-labelledby="adm-paket-judul">
      <div className="kepala-detail">
        <h2 id="adm-paket-judul">Paket sewa</h2>
        <button type="button" className="tombol-utama" onClick={() => buka({})}>Buat paket</button>
      </div>

      {formulir && (
        <FormulirPaket
          key={formulir.paket?.bundle_id ?? 'baru'}
          paket={formulir.paket}
          alat={alat}
          onBatal={() => setFormulir(null)}
          onSelesai={(teks) => {
            setFormulir(null);
            setPesan({ jenis: 'sukses', teks });
            muat();
          }}
        />
      )}

      {pesan && <p className={pesan.jenis === 'galat' ? 'pesan-galat' : 'pesan-sukses'} role="alert">{pesan.teks}</p>}
      {memuat && <Rangka teks="Memuat paket…" />}
      {galat && <p className="pesan-galat" role="alert">{galat}</p>}
      {!memuat && !galat && paket.length === 0 && <p className="pesan-kosong">Belum ada paket sewa.</p>}

      <ul className="adm-paket-daftar">
        {paket.map((p) => (
          <li key={p.bundle_id} className={p.is_aktif ? 'adm-paket-item' : 'adm-paket-item adm-paket-mati'}>
            <div>
              <h3>{p.nama} {!p.is_aktif && <span className="det-lencana">Nonaktif</span>}</h3>
              <p>{p.komponen.map((k) => `${k.kuantitas}× ${k.nama}`).join(', ') || 'Tanpa komponen'}</p>
            </div>
            <strong>{rupiah(p.harga_bundle)} <small>/ hari</small></strong>
            <div className="adm-aksi">
              <button type="button" className="tombol-kecil" onClick={() => buka({ paket: p })} aria-label={`Ubah paket ${p.nama}`}>Ubah</button>
              <button type="button" className={p.is_aktif ? 'tombol-hapus' : 'tombol-kecil'} onClick={() => ubahAktif(p)} aria-label={`${p.is_aktif ? 'Nonaktifkan' : 'Aktifkan'} paket ${p.nama}`}>
                {p.is_aktif ? 'Nonaktifkan' : 'Aktifkan'}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function FormulirPaket({ paket, alat, onSelesai, onBatal }) {
  const [nama, setNama] = useState(paket?.nama ?? '');
  const [deskripsi, setDeskripsi] = useState(paket?.deskripsi ?? '');
  const [harga, setHarga] = useState(paket?.harga_bundle ?? '');
  const [foto, setFoto] = useState(paket?.foto_url ?? '');
  const [komponen, setKomponen] = useState(
    () => paket?.komponen.map((k) => ({ item_id: String(k.item_id), kuantitas: k.kuantitas })) ?? [{ item_id: '', kuantitas: 1 }]
  );
  const [galat, setGalat] = useState(null);
  const [menyimpan, setMenyimpan] = useState(false);
  const sidik = JSON.stringify([nama, deskripsi, harga, foto, komponen]);
  const awal = useRef(sidik);
  useCegahKeluar(sidik !== awal.current);

  const ubahBaris = (i, perubahan) => setKomponen((s) => s.map((k, n) => (n === i ? { ...k, ...perubahan } : k)));
  const terpakai = new Set(komponen.map((k) => k.item_id));
  // Pembanding untuk harga khusus (REQ-4.3.6): total tarif bila komponennya disewa satuan.
  const totalSatuan = komponen.reduce(
    (n, k) => n + Number(alat.find((a) => String(a.item_id) === k.item_id)?.tarif_harian || 0) * Number(k.kuantitas || 0),
    0
  );

  async function simpan(e) {
    e.preventDefault();
    setGalat(null);
    setMenyimpan(true);
    try {
      const foto_url = foto.trim() || null;
      if (foto_url && foto_url !== paket?.foto_url) await bisaDimuat(foto_url);
      const data = { nama, deskripsi: deskripsi.trim() || null, harga_bundle: harga, foto_url, komponen };
      if (paket) await api.inventaris.ubahBundle(paket.bundle_id, data);
      else await api.inventaris.tambahBundle(data);
      onSelesai(`"${nama}" ${paket ? 'diperbarui' : 'dibuat'}.`);
    } catch (err) {
      setGalat(err.message);
      setMenyimpan(false);
    }
  }

  return (
    <form className="prf-kartu prf-form adm-form" onSubmit={simpan} aria-label={paket ? `Ubah ${paket.nama}` : 'Buat paket'}>
      <h2>{paket ? `Ubah ${paket.nama}` : 'Buat paket'}</h2>

      <div className="adm-grid">
        <label>
          Nama paket
          <input type="text" name="nama" value={nama} onChange={(e) => setNama(e.target.value)} minLength={2} maxLength={150} required autoFocus />
        </label>
        <label>
          Harga paket per hari (Rp)
          <input type="number" inputMode="numeric" name="harga_bundle" value={harga} onChange={(e) => setHarga(e.target.value)} min="1" step="1" required />
        </label>
      </div>

      <label>
        Deskripsi (opsional)
        <textarea rows={2} name="deskripsi" value={deskripsi} onChange={(e) => setDeskripsi(e.target.value)} maxLength={500} />
      </label>

      <label>
        URL foto paket (opsional)
        <input type="url" name="foto_url" value={foto} onChange={(e) => setFoto(e.target.value)} maxLength={500} placeholder="https://…/foto.jpg" />
      </label>

      <fieldset className="adm-komponen">
        <legend>Isi paket</legend>
        {komponen.map((k, i) => (
          <div className="adm-komponen-baris" key={i}>
            <select value={k.item_id} onChange={(e) => ubahBaris(i, { item_id: e.target.value })} required aria-label={`Alat komponen ${i + 1}`}>
              <option value="">Pilih alat</option>
              {alat.map((a) => (
                <option key={a.item_id} value={String(a.item_id)} disabled={String(a.item_id) !== k.item_id && terpakai.has(String(a.item_id))}>
                  {a.nama} — {rupiah(a.tarif_harian)}
                </option>
              ))}
            </select>
            <input type="number" inputMode="numeric" value={k.kuantitas} onChange={(e) => ubahBaris(i, { kuantitas: e.target.value })} min="1" step="1" required aria-label={`Jumlah komponen ${i + 1}`} />
            <button type="button" className="krj-hapus" onClick={() => setKomponen((s) => s.filter((_, n) => n !== i))} disabled={komponen.length === 1} aria-label={`Buang komponen ${i + 1}`}>
              <IkonSampah ukuran="sm" />
            </button>
          </div>
        ))}
        <button type="button" className="tombol-sekunder" onClick={() => setKomponen((s) => [...s, { item_id: '', kuantitas: 1 }])}>
          <IkonTambah ukuran="sm" /> Tambah alat ke paket
        </button>
      </fieldset>

      {totalSatuan > 0 && (
        <p className="prf-bantu">
          Disewa satuan: {rupiah(totalSatuan)} / hari.
          {Number(harga) > 0 && (Number(harga) < totalSatuan
            ? ` Pelanggan hemat ${rupiah(totalSatuan - Number(harga))}.`
            : ' Harga paket tidak lebih murah daripada sewa satuan.')}
        </p>
      )}

      {galat && <p className="pesan-galat" role="alert">{galat}</p>}

      <div className="adm-aksi">
        <button type="button" className="tombol-sekunder" onClick={onBatal} disabled={menyimpan}>Batal</button>
        <button type="submit" className="tombol-utama" disabled={menyimpan}>
          {menyimpan ? 'Menyimpan…' : paket ? 'Simpan perubahan' : 'Buat paket'}
        </button>
      </div>
    </form>
  );
}
