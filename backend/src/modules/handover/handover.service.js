const db = require('../../config/database');
const { STATUS_PESANAN, KONDISI_ALAT } = require('../../constants');
const { NotFoundError, ConflictError, ValidationError } = require('../../utils/errors');
const { catatAudit, AKSI_AUDIT } = require('../../middleware/auditLogger');
const { bulatkanRupiah } = require('../../utils/helpers');
const orderService = require('../order/order.service');

/**
 * Modul serah-terima & pengembalian — REQ-4.5.1 s.d. REQ-4.5.5.
 *
 * Hanya PETUGAS dan ADMIN yang dapat mengisi checklist (FR-039).
 */

/**
 * Catat serah-terima alat — REQ-4.5.1.
 * Transisi: DISIAPKAN → SEDANG_DISEWA.
 *
 * @param {object} params
 * @param {number|string} params.orderId
 * @param {number|string} params.petugasId
 * @param {string} [params.catatan]
 * @param {string} [params.foto_url]
 * @param {Array<{item_id: number, kuantitas: number, kondisi: string, kelengkapan: boolean, catatan?: string}>} params.items
 */
async function catatSerahTerima({ orderId, petugasId, catatan, fotoUrl, items }) {
  return db.transaction(async (trx) => {
    const pesanan = await trx('Order').where({ order_id: orderId }).forUpdate().first();
    if (!pesanan) throw new NotFoundError('Pesanan tidak ditemukan.');

    if (pesanan.status !== STATUS_PESANAN.DISIAPKAN) {
      throw new ConflictError(
        `Serah-terima hanya dapat dicatat saat pesanan berstatus DISIAPKAN. Status saat ini: ${pesanan.status}.`,
        'STATUS_TIDAK_SESUAI'
      );
    }

    await validasiChecklistTerhadapReservasi(trx, orderId, items);

    const [checklistId] = await trx('ChecklistRecord').insert({
      order_id: orderId,
      tipe: 'SERAH_TERIMA',
      petugas_id: petugasId,
      waktu_aktual: trx.fn.now(),
      catatan: catatan || null,
      foto_url: fotoUrl || null,
    });

    if (items && items.length > 0) {
      await trx('ChecklistItem').insert(
        items.map((i) => ({
          checklist_id: checklistId,
          item_id: i.item_id,
          kuantitas: i.kuantitas,
          kondisi: i.kondisi,
          kelengkapan: i.kelengkapan,
          catatan: i.catatan || null,
        }))
      );
    }

    await catatAudit({
      trx,
      aksi: AKSI_AUDIT.SERAH_TERIMA,
      entity: 'Order',
      entityId: orderId,
      aktorId: petugasId,
      sesudah: { checklist_id: String(checklistId), jumlah_item: items?.length || 0 },
    });

    await orderService.ubahStatus({
      orderId,
      statusBaru: STATUS_PESANAN.SEDANG_DISEWA,
      aktorId: petugasId,
      keterangan: 'Alat diserahkan ke pelanggan.',
      trx,
    });

    return { checklist_id: String(checklistId) };
  });
}

/**
 * Hitung nominal denda keterlambatan dari tarif — REQ-4.7.1 (fungsi murni).
 *
 * Aturan (SRS tidak menetapkan urutan prioritas): bila kedua tarif ada, hari penuh
 * dikenai tarif per hari dan sisa jam (dibulatkan ke atas) dikenai tarif per jam,
 * dengan sisa jam tidak melebihi satu hari denda. Bila hanya satu tarif ada,
 * seluruh keterlambatan dibulatkan ke atas pada satuan tarif tersebut.
 *
 * @param {number} menitTerlambat
 * @param {{ perJam: number|null, perHari: number|null }} tarif
 */
function hitungNominalDenda(menitTerlambat, { perJam = null, perHari = null } = {}) {
  if (menitTerlambat <= 0) return { nominal: 0, hari: 0, jam: 0 };

  if (perJam != null && perHari != null) {
    const hari = Math.floor(menitTerlambat / 1440);
    const jam = Math.ceil((menitTerlambat % 1440) / 60);
    const nominal = hari * perHari + Math.min(jam * perJam, perHari);
    return { nominal: bulatkanRupiah(nominal), hari, jam };
  }
  if (perHari != null) {
    const hari = Math.ceil(menitTerlambat / 1440);
    return { nominal: bulatkanRupiah(hari * perHari), hari, jam: 0 };
  }
  if (perJam != null) {
    // Pembulatan ke atas: terlambat 61 menit dihitung 2 jam.
    const jam = Math.ceil(menitTerlambat / 60);
    return { nominal: bulatkanRupiah(jam * perJam), hari: 0, jam };
  }
  return { nominal: 0, hari: 0, jam: 0 };
}

/**
 * Hitung denda keterlambatan sebuah pesanan — REQ-4.7.1.
 *
 * Tarif per alat dipakai bila ada, jika tidak tarif umum (item_id NULL). Denda tetap
 * satu baris per pesanan; bila alat-alatnya punya tarif berbeda, dipakai tarif
 * tertinggi agar pesanan tanpa tarif khusus tetap dihitung persis seperti tarif umum.
 * Bila tarif tidak ditemukan sama sekali, denda 0 — sistem tidak boleh gagal total
 * hanya karena admin belum mengatur tarif.
 *
 * @param {import('knex').Knex|import('knex').Knex.Transaction} trx
 * @param {{ itemIds: Array<number|string>, menitTerlambat: number }} params
 */
async function hitungDendaKeterlambatan(trx, { itemIds = [], menitTerlambat }) {
  if (menitTerlambat <= 0) return { nominal: 0 };

  const daftarTarif = await trx('PenaltyRate')
    .whereIn('tipe', ['DENDA_PER_JAM', 'DENDA_PER_HARI'])
    .where((q) => {
      q.whereNull('item_id');
      if (itemIds.length > 0) q.orWhereIn('item_id', itemIds);
    });

  const tarifEfektif = (tipe) => {
    const umum = daftarTarif.find((t) => t.tipe === tipe && t.item_id == null);
    const kandidat = (itemIds.length > 0 ? itemIds : [null]).map((id) => {
      const khusus = id == null ? null : daftarTarif.find((t) => t.tipe === tipe && String(t.item_id) === String(id));
      return khusus || umum;
    }).filter(Boolean).map((t) => Number(t.nominal));
    return kandidat.length > 0 ? Math.max(...kandidat) : null;
  };

  const perJam = tarifEfektif('DENDA_PER_JAM');
  const perHari = tarifEfektif('DENDA_PER_HARI');
  if (perJam == null && perHari == null) {
    return { nominal: 0, catatan: 'Tarif denda belum diatur admin.' };
  }
  return { ...hitungNominalDenda(menitTerlambat, { perJam, perHari }), perJam, perHari };
}

/**
 * Pastikan setiap baris checklist mengacu ke alat yang benar-benar dipesan, dengan
 * jumlah tidak melebihi yang direservasi — mencegah ganti rugi untuk alat yang tidak disewa.
 *
 * @returns {Promise<Map<string, number>>} item_id → kuantitas terreservasi
 */
async function validasiChecklistTerhadapReservasi(trx, orderId, items) {
  const reservasi = await trx('StockReservation')
    .where({ order_id: orderId, status: 'AKTIF' })
    .groupBy('item_id')
    .select('item_id')
    .sum({ kuantitas: 'kuantitas' });
  const dipesan = new Map(reservasi.map((r) => [String(r.item_id), Number(r.kuantitas)]));

  const dicatat = new Map();
  for (const i of items || []) {
    const kunci = String(i.item_id);
    if (!dipesan.has(kunci)) {
      throw new ValidationError(`Alat #${kunci} tidak termasuk dalam pesanan ini.`);
    }
    dicatat.set(kunci, (dicatat.get(kunci) || 0) + Number(i.kuantitas || 1));
  }
  for (const [kunci, jumlah] of dicatat) {
    if (jumlah > dipesan.get(kunci)) {
      throw new ValidationError(
        `Jumlah alat #${kunci} pada checklist (${jumlah}) melebihi jumlah yang dipesan (${dipesan.get(kunci)}).`
      );
    }
  }
  return dipesan;
}

/**
 * Catat pengembalian — REQ-4.5.2, REQ-4.5.4, REQ-4.5.5.
 * Transisi: SEDANG_DISEWA → DIKEMBALIKAN.
 *
 * Menghasilkan dua jenis biaya tambahan:
 *   1. Denda keterlambatan (REQ-4.7.1)
 *   2. Biaya ganti rugi untuk alat rusak berat / hilang (REQ-4.7.2)
 */
async function catatPengembalian({ orderId, petugasId, catatan, fotoUrl, items, waktuKembali }) {
  return db.transaction(async (trx) => {
    const pesanan = await trx('Order').where({ order_id: orderId }).forUpdate().first();
    if (!pesanan) throw new NotFoundError('Pesanan tidak ditemukan.');

    if (pesanan.status !== STATUS_PESANAN.SEDANG_DISEWA) {
      throw new ConflictError(
        `Pengembalian hanya dapat dicatat saat pesanan berstatus SEDANG_DISEWA. Status saat ini: ${pesanan.status}.`,
        'STATUS_TIDAK_SESUAI'
      );
    }

    // waktuKembali hanya diteruskan rute untuk ADMIN; petugas selalu memakai waktu server.
    const waktuServer = new Date();
    const waktuAktual = waktuKembali ? new Date(waktuKembali) : waktuServer;
    if (waktuAktual > waktuServer) {
      throw new ValidationError('Waktu pengembalian tidak boleh di masa depan.');
    }
    if (waktuKembali) {
      const serahTerima = await trx('ChecklistRecord')
        .where({ order_id: orderId, tipe: 'SERAH_TERIMA' })
        .first('waktu_aktual');
      // dateStrings: DATETIME dibaca sebagai teks WIB tanpa zona waktu.
      const waktuSerah = serahTerima && new Date(`${String(serahTerima.waktu_aktual).replace(' ', 'T')}+07:00`);
      if (waktuSerah && waktuAktual < waktuSerah) {
        throw new ValidationError('Waktu pengembalian tidak boleh sebelum waktu serah-terima.');
      }
    }
    if (waktuKembali) {
      await catatAudit({
        trx,
        aksi: AKSI_AUDIT.PENGEMBALIAN,
        entity: 'Order',
        entityId: orderId,
        aktorId: petugasId,
        sebelum: { waktu_server: waktuServer.toISOString() },
        sesudah: { waktu_kembali: waktuAktual.toISOString() },
        keterangan: 'Waktu pengembalian diisi manual oleh admin.',
      });
    }

    const dipesan = await validasiChecklistTerhadapReservasi(trx, orderId, items);

    // ─── 1. Denda keterlambatan ──────────────────────────────────────────────
    // Tanggal selesai bersifat inklusif; keterlambatan dihitung dari akhir hari selesai.
    const batasKembali = new Date(`${pesanan.tanggal_selesai}T23:59:59+07:00`);
    const selisihMenit = Math.max(0, Math.floor((waktuAktual - batasKembali) / 60000));

    let totalBiayaTambahan = 0;

    if (selisihMenit > 0) {
      const denda = await hitungDendaKeterlambatan(trx, { itemIds: [...dipesan.keys()], menitTerlambat: selisihMenit });

      if (denda.nominal > 0) {
        await trx('Penalty').insert({
          order_id: orderId,
          tipe: 'DENDA_KETERLAMBATAN',
          durasi_terlambat_menit: selisihMenit,
          nominal: denda.nominal,
          status_pelunasan: 'BELUM_LUNAS',
        });
        totalBiayaTambahan += denda.nominal;
      }

      await catatAudit({
        trx,
        aksi: AKSI_AUDIT.DENDA_TERAPKAN,
        entity: 'Order',
        entityId: orderId,
        aktorId: petugasId,
        sesudah: { menit_terlambat: selisihMenit, nominal_denda: denda.nominal },
      });
    }

    // ─── 2. Catat checklist kondisi ──────────────────────────────────────────
    const [checklistId] = await trx('ChecklistRecord').insert({
      order_id: orderId,
      tipe: 'PENGEMBALIAN',
      petugas_id: petugasId,
      waktu_aktual: waktuAktual,
      catatan: catatan || null,
      foto_url: fotoUrl || null,
    });

    if (items && items.length > 0) {
      await trx('ChecklistItem').insert(
        items.map((i) => ({
          checklist_id: checklistId,
          item_id: i.item_id,
          kuantitas: i.kuantitas,
          kondisi: i.kondisi,
          kelengkapan: i.kelengkapan,
          catatan: i.catatan || null,
        }))
      );
    }

    // ─── 3. Ganti rugi + perbarui kondisi alat ───────────────────────────────
    // Kunci alat terdampak berurutan item_id, sama seperti checkout, agar tidak saling deadlock.
    const idTerdampak = [...new Set((items || [])
      .filter((i) => [KONDISI_ALAT.RUSAK_BERAT, KONDISI_ALAT.HILANG].includes(i.kondisi))
      .map((i) => Number(i.item_id)))].sort((a, b) => a - b);
    if (idTerdampak.length) {
      await trx('Item').whereIn('item_id', idTerdampak).orderBy('item_id').forUpdate().select('item_id');
    }

    for (const item of items || []) {
      // REQ-4.5.3 & SRS §5.5 — unit rusak berat / hilang tidak kembali ke stok sewa.
      // Hanya unit terdampak yang dikurangi dari stok_fisik (bukan seluruh record alat);
      // unit rusak berat yang selesai diperbaiki ditambahkan kembali oleh admin lewat inventaris.
      // Rusak ringan tetap dapat disewakan: kondisinya cukup tercatat di checklist,
      // dan status yang diatur admin tidak pernah ditimpa.
      if ([KONDISI_ALAT.RUSAK_BERAT, KONDISI_ALAT.HILANG].includes(item.kondisi)) {
        const kuantitas = Number(item.kuantitas || 1);
        const alat = await trx('Item').where({ item_id: item.item_id }).forUpdate().first();
        const stokBaru = Math.max(0, alat.stok_fisik - kuantitas);
        const perubahan = { stok_fisik: stokBaru, updated_at: trx.fn.now() };
        // Seluruh record alat baru ditandai tidak tersedia bila tak tersisa unit,
        // dan hanya bila statusnya belum diubah admin.
        if (stokBaru === 0 && alat.status_kondisi === 'TERSEDIA') {
          perubahan.status_kondisi = item.kondisi === KONDISI_ALAT.HILANG ? 'HILANG' : 'RUSAK';
        }
        await trx('Item').where({ item_id: item.item_id }).update(perubahan);

        await catatAudit({
          trx,
          aksi: AKSI_AUDIT.INVENTARIS_KONDISI,
          entity: 'Item',
          entityId: item.item_id,
          aktorId: petugasId,
          sebelum: { stok_fisik: alat.stok_fisik, status_kondisi: alat.status_kondisi },
          sesudah: { stok_fisik: stokBaru, status_kondisi: perubahan.status_kondisi || alat.status_kondisi },
          keterangan: `${kuantitas} unit ${item.kondisi} saat pengembalian pesanan #${orderId}.`,
        });

        // REQ-4.7.2 — biaya ganti rugi.
        const tarifGantiRugi = await trx('PenaltyRate')
          .where({ tipe: 'GANTI_RUGI_DEFAULT', item_id: item.item_id })
          .first()
          .then(async (khusus) => {
            if (khusus) return khusus;
            return trx('PenaltyRate').where({ tipe: 'GANTI_RUGI_DEFAULT', item_id: null }).first();
          });

        if (tarifGantiRugi) {
          const nominal = bulatkanRupiah(Number(tarifGantiRugi.nominal) * kuantitas);

          await trx('Penalty').insert({
            order_id: orderId,
            tipe: 'GANTI_RUGI',
            item_id: item.item_id,
            nominal,
            status_pelunasan: 'BELUM_LUNAS',
          });
          totalBiayaTambahan += nominal;
        }
      }
    }

    // ─── 4. Perbarui total & lepas reservasi ─────────────────────────────────
    const totalAkhir = Number(pesanan.total_sewa) + totalBiayaTambahan;

    await trx('Order').where({ order_id: orderId }).update({
      total_biaya_tambahan: totalBiayaTambahan,
      total_akhir: totalAkhir,
      updated_at: trx.fn.now(),
    });

    // Reservasi menjadi TERPAKAI — riwayat tetap tersimpan, dan Availability Engine
    // mengabaikannya karena hanya baris berstatus AKTIF yang menahan stok.
    await trx('StockReservation')
      .where({ order_id: orderId, status: 'AKTIF' })
      .update({ status: 'TERPAKAI', updated_at: trx.fn.now() });

    await catatAudit({
      trx,
      aksi: AKSI_AUDIT.PENGEMBALIAN,
      entity: 'Order',
      entityId: orderId,
      aktorId: petugasId,
      sesudah: {
        checklist_id: String(checklistId),
        menit_terlambat: selisihMenit,
        total_biaya_tambahan: totalBiayaTambahan,
        total_akhir: totalAkhir,
      },
    });

    await orderService.ubahStatus({
      orderId,
      statusBaru: STATUS_PESANAN.DIKEMBALIKAN,
      aktorId: petugasId,
      keterangan: 'Alat dikembalikan dan diperiksa.',
      trx,
    });

    return {
      checklist_id: String(checklistId),
      menit_terlambat: selisihMenit,
      total_biaya_tambahan: totalBiayaTambahan,
      total_akhir: totalAkhir,
    };
  });
}

/** Daftar pesanan yang perlu diserahkan/dikembalikan petugas — REQ-4.5.1. */
async function daftarTugasPetugas() {
  // Nomor telepon dan jumlah unit ikut dikirim: petugas memakainya untuk
  // menghubungi penyewa dan memperkirakan jumlah alat yang harus dibawa.
  const dasar = () =>
    db('Order')
      .join('User', 'User.user_id', 'Order.user_id')
      .leftJoin('OrderItem', 'OrderItem.order_id', 'Order.order_id')
      .groupBy('Order.order_id', 'Order.kode_pesanan', 'Order.status', 'Order.tanggal_mulai',
        'Order.tanggal_selesai', 'User.nama', 'User.nomor_telepon')
      .select(
        'Order.order_id',
        'Order.kode_pesanan',
        'Order.status',
        'Order.tanggal_mulai',
        'Order.tanggal_selesai',
        'User.nama as pelanggan',
        'User.nomor_telepon as pelanggan_telepon'
      )
      .count({ jumlah_item: 'OrderItem.order_item_id' });

  const perluDiserahkan = await dasar().where('Order.status', STATUS_PESANAN.DISIAPKAN);
  const perluDikembalikan = await dasar().where('Order.status', STATUS_PESANAN.SEDANG_DISEWA);

  return {
    perlu_disarahkan: perluDiserahkan.map(formatTugas),
    perlu_dikembalikan: perluDikembalikan.map(formatTugas),
  };
}

function formatTugas(p) {
  return {
    order_id: String(p.order_id),
    kode_pesanan: p.kode_pesanan,
    pelanggan: p.pelanggan,
    pelanggan_telepon: p.pelanggan_telepon || null,
    jumlah_item: Number(p.jumlah_item) || 0,
    status: p.status,
    tanggal_mulai: p.tanggal_mulai,
    tanggal_selesai: p.tanggal_selesai,
  };
}

/** Detail checklist sebuah pesanan. */
async function ambilChecklist(orderId) {
  const records = await db('ChecklistRecord')
    .leftJoin('User', 'User.user_id', 'ChecklistRecord.petugas_id')
    .where('ChecklistRecord.order_id', orderId)
    .select('ChecklistRecord.*', 'User.nama as petugas')
    .orderBy('waktu_aktual');

  const hasil = [];
  for (const r of records) {
    const items = await db('ChecklistItem')
      .join('Item', 'Item.item_id', 'ChecklistItem.item_id')
      .where('ChecklistItem.checklist_id', r.checklist_id)
      .select('ChecklistItem.*', 'Item.nama', 'Item.kode_barang');

    hasil.push({
      checklist_id: String(r.checklist_id),
      tipe: r.tipe,
      petugas: r.petugas,
      waktu_aktual: r.waktu_aktual,
      catatan: r.catatan,
      foto_url: r.foto_url,
      items: items.map((i) => ({
        item_id: String(i.item_id),
        kode_barang: i.kode_barang,
        nama: i.nama,
        kuantitas: i.kuantitas,
        kondisi: i.kondisi,
        kelengkapan: Boolean(i.kelengkapan),
        catatan: i.catatan,
      })),
    });
  }
  return hasil;
}

module.exports = {
  catatSerahTerima,
  catatPengembalian,
  hitungDendaKeterlambatan,
  hitungNominalDenda,
  daftarTugasPetugas,
  ambilChecklist,
};
