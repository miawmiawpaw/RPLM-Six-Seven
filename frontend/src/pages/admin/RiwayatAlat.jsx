import { useEffect, useState } from 'react';
import { api } from '../../api/client';
import Rangka from '../../components/Rangka';
import { kelasStatus, labelStatus, tanggal } from '../../utils/format';

/** Riwayat penyewaan satu alat — REQ-4.3.4. */
export default function RiwayatAlat({ alat, onTutup }) {
  const [daftar, setDaftar] = useState(null);
  const [galat, setGalat] = useState(null);

  useEffect(() => {
    api.inventaris
      .riwayatAlat(alat.item_id)
      .then((hasil) => setDaftar(hasil.data))
      .catch((err) => setGalat(err.message));
  }, [alat.item_id]);

  return (
    <section className="prf-kartu adm-form" aria-labelledby="adm-riwayat-judul">
      <div className="kepala-detail">
        <h2 id="adm-riwayat-judul">Riwayat sewa {alat.nama} ({alat.kode_barang})</h2>
        <button type="button" className="tombol-sekunder" onClick={onTutup} autoFocus>Tutup</button>
      </div>

      {galat && <p className="pesan-galat" role="alert">{galat}</p>}
      {!galat && !daftar && <Rangka teks="Memuat riwayat…" />}
      {daftar?.length === 0 && <p className="pesan-kosong">Alat ini belum pernah dipesan.</p>}

      {daftar?.length > 0 && (
        <div className="adm-gulir">
          <table className="tabel">
            <thead>
              <tr>
                <th>Pesanan</th>
                <th>Pelanggan</th>
                <th>Jadwal sewa</th>
                <th>Jumlah</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {daftar.map((r) => (
                <tr key={r.order_id}>
                  <td>{r.kode_pesanan}</td>
                  <td>{r.pelanggan}</td>
                  <td>{tanggal(r.tanggal_mulai)} – {tanggal(r.tanggal_selesai)}</td>
                  <td>{r.kuantitas}</td>
                  <td><span className={kelasStatus(r.status)}>{labelStatus(r.status)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
