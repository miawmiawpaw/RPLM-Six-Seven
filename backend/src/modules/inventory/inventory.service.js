const db = require('../../config/database');
const { PERAN } = require('../../constants');
const { NotFoundError, ConflictError } = require('../../utils/errors');
const { formatTanggal } = require('../../utils/helpers');
const { catatAudit, AKSI_AUDIT } = require('../../middleware/auditLogger');

/**
 * Modul inventaris — REQ-4.3.1 s.d. REQ-4.3.10.
 * Hanya ADMIN yang dapat mengubah data alat (SRS §5.5).
 */

/** Daftar alat untuk admin — termasuk yang nonaktif, agar riwayat tetap terlihat. */
async function daftarAlat({ kategori, kataKunci, sertakanNonaktif = true, halaman = 1, batas = 20 } = {}) {
  const query = db('Item')
    .join('Category', 'Category.category_id', 'Item.category_id')
    .select(
      'Item.item_id',
      'Item.kode_barang',
      'Item.nama',
      'Item.merk',
      'Item.stok_fisik',
      'Item.stok_minimum',
      'Item.tarif_harian',
      'Item.status_kondisi',
      'Item.is_aktif',
      'Item.category_id',
      'Category.nama as kategori'
    );

  if (!sertakanNonaktif) query.where('Item.is_aktif', true);
  if (kategori) query.where('Item.category_id', kategori);
  if (kataKunci) {
    query.where((q) => q.where('Item.nama', 'like', `%${kataKunci}%`).orWhere('Item.kode_barang', 'like', `%${kataKunci}%`));
  }

  const totalQuery = query.clone().clearSelect().clearOrder().count({ n: 'Item.item_id' });
  const [total] = await totalQuery;

  const baris = await query
    .orderBy('Item.kode_barang')
    .limit(batas)
    .offset((halaman - 1) * batas);

  return {
    data: baris.map(formatAlat),
    meta: { halaman, batas, total: Number(total.n) },
  };
}

function formatAlat(a) {
  return {
    item_id: String(a.item_id),
    kode_barang: a.kode_barang,
    nama: a.nama,
    merk: a.merk,
    category_id: String(a.category_id),
    kategori: a.kategori,
    stok_fisik: a.stok_fisik,
    stok_minimum: a.stok_minimum,
    tarif_harian: Number(a.tarif_harian),
    status_kondisi: a.status_kondisi,
    is_aktif: Boolean(a.is_aktif),
    // FR-027 — peringatan bila stok di bawah ambang minimum.
    stok_menipis: a.stok_fisik <= a.stok_minimum,
  };
}

async function ambilAlat(itemId, trx = db) {
  const item = await trx('Item')
    .join('Category', 'Category.category_id', 'Item.category_id')
    .where('Item.item_id', itemId)
    .select('Item.*', 'Category.nama as kategori')
    .first();

  if (!item) throw new NotFoundError('Alat tidak ditemukan.');
  return formatAlat(item);
}

/**
 * REQ-4.3.4 — riwayat penyewaan satu alat, termasuk yang tersewa lewat paket.
 * Dibaca dari StockReservation karena di sanalah komponen paket tercatat per alat.
 * shortcut: 50 pesanan terbaru saja, tambah paginasi bila admin perlu lebih jauh.
 */
async function riwayatAlat(itemId) {
  await ambilAlat(itemId);
  const baris = await db('StockReservation as r')
    .join('Order as o', 'o.order_id', 'r.order_id')
    .join('User as u', 'u.user_id', 'o.user_id')
    .where('r.item_id', itemId)
    .groupBy('o.order_id', 'o.kode_pesanan', 'u.nama', 'o.tanggal_mulai', 'o.tanggal_selesai', 'o.status')
    .select('o.order_id', 'o.kode_pesanan', 'u.nama as pelanggan', 'o.tanggal_mulai', 'o.tanggal_selesai', 'o.status')
    .sum({ kuantitas: 'r.kuantitas' })
    .orderBy('o.tanggal_mulai', 'desc')
    .orderBy('o.order_id', 'desc')
    .limit(50);

  return baris.map((b) => ({ ...b, order_id: String(b.order_id), kuantitas: Number(b.kuantitas) }));
}

/** Ubah galat indeks unik menjadi pesan yang dapat dipahami admin (sebelumnya 500). */
function tolakKodeGanda(err) {
  if (err.code === 'ER_DUP_ENTRY') throw new ConflictError('Kode barang sudah dipakai alat lain.', 'KODE_BARANG_GANDA');
  throw err;
}

/** REQ-4.3.2 — tambah alat. */
async function tambahAlat(data, aktorId) {
  return db.transaction(async (trx) => {
    const [itemId] = await trx('Item').insert({
      kode_barang: data.kode_barang,
      nama: data.nama,
      category_id: data.category_id,
      merk: data.merk || null,
      stok_fisik: data.stok_fisik,
      stok_minimum: data.stok_minimum ?? 1,
      tarif_harian: data.tarif_harian,
      status_kondisi: data.status_kondisi || 'TERSEDIA',
      is_aktif: true,
    }).catch(tolakKodeGanda);

    await catatAudit({
      trx,
      aksi: AKSI_AUDIT.INVENTARIS_TAMBAH,
      entity: 'Item',
      entityId: itemId,
      aktorId,
      sesudah: data,
    });

    return ambilAlat(itemId, trx);
  });
}

/** REQ-4.3.3 — ubah alat. */
async function ubahAlat(itemId, perubahan, aktorId) {
  return db.transaction(async (trx) => {
    const sebelum = await trx('Item').where({ item_id: itemId }).first();
    if (!sebelum) throw new NotFoundError('Alat tidak ditemukan.');

    await trx('Item').where({ item_id: itemId }).update({
      ...perubahan,
      updated_at: trx.fn.now(),
    }).catch(tolakKodeGanda);

    await catatAudit({
      trx,
      aksi: AKSI_AUDIT.INVENTARIS_UBAH,
      entity: 'Item',
      entityId: itemId,
      aktorId,
      sebelum: {
        nama: sebelum.nama,
        stok_fisik: sebelum.stok_fisik,
        tarif_harian: Number(sebelum.tarif_harian),
        status_kondisi: sebelum.status_kondisi,
        is_aktif: Boolean(sebelum.is_aktif),
      },
      sesudah: perubahan,
    });

    return ambilAlat(itemId, trx);
  });
}

/**
 * REQ-4.3.3 — hapus alat.
 * ADR-05: soft delete. Menghapus baris akan memutus riwayat pesanan lama yang
 * mereferensikannya (REQ-4.3.4), jadi yang dinonaktifkan hanyalah flag `is_aktif`.
 */
async function hapusAlat(itemId, aktorId) {
  return db.transaction(async (trx) => {
    const sebelum = await trx('Item').where({ item_id: itemId }).first();
    if (!sebelum) throw new NotFoundError('Alat tidak ditemukan.');

    if (!sebelum.is_aktif) {
      return { sudahNonaktif: true, item: await ambilAlat(itemId, trx) };
    }

    // Menolak menonaktifkan alat yang masih terikat pesanan. Reservasi berstatus AKTIF sejak
    // pesanan dibuat sampai alat dikembalikan, dibatalkan, atau kedaluwarsa.
    const reservasiAktif = await trx('StockReservation').where({ item_id: itemId, status: 'AKTIF' }).first();

    if (reservasiAktif) {
      throw new ConflictError(
        'Alat tidak dapat dinonaktifkan karena masih terikat pada pesanan aktif.',
        'ALAT_SEDANG_DIPAKAI'
      );
    }

    // REQ-4.3.8 — komponen paket aktif tidak boleh hilang diam-diam.
    const paket = await trx('BundleItem')
      .join('Bundle', 'Bundle.bundle_id', 'BundleItem.bundle_id')
      .where('BundleItem.item_id', itemId)
      .where('Bundle.is_aktif', true)
      .select('Bundle.nama')
      .first();
    if (paket) {
      throw new ConflictError(`Alat masih menjadi komponen paket "${paket.nama}". Ubah atau nonaktifkan paketnya dulu.`, 'ALAT_KOMPONEN_PAKET');
    }

    await trx('Item').where({ item_id: itemId }).update({ is_aktif: false, updated_at: trx.fn.now() });

    await catatAudit({
      trx,
      aksi: AKSI_AUDIT.INVENTARIS_HAPUS,
      entity: 'Item',
      entityId: itemId,
      aktorId,
      sebelum: { nama: sebelum.nama, is_aktif: true },
      sesudah: { is_aktif: false },
      keterangan: 'Dinonaktifkan (soft delete) — riwayat pesanan tetap utuh.',
    });

    return { sudahNonaktif: false, item: await ambilAlat(itemId, trx) };
  });
}

/** REQ-4.3.8 — ubah status kondisi alat. */
async function ubahKondisi({ itemId, statusKondisi, aktorId }) {
  return db.transaction(async (trx) => {
    const sebelum = await trx('Item').where({ item_id: itemId }).first();
    if (!sebelum) throw new NotFoundError('Alat tidak ditemukan.');

    await trx('Item').where({ item_id: itemId }).update({
      status_kondisi: statusKondisi,
      updated_at: trx.fn.now(),
    });

    await catatAudit({
      trx,
      aksi: AKSI_AUDIT.INVENTARIS_KONDISI,
      entity: 'Item',
      entityId: itemId,
      aktorId,
      sebelum: { status_kondisi: sebelum.status_kondisi },
      sesudah: { status_kondisi: statusKondisi },
    });

    return ambilAlat(itemId, trx);
  });
}

/**
 * FR-027 — daftar alat yang stoknya di bawah ambang minimum.
 * Dipakai dashboard admin untuk peringatan restok.
 */
async function alatStokMenipis() {
  const baris = await db('Item')
    .where('is_aktif', true)
    .whereRaw('stok_fisik <= stok_minimum')
    .select('item_id', 'kode_barang', 'nama', 'stok_fisik', 'stok_minimum');

  return baris.map((b) => ({
    item_id: String(b.item_id),
    kode_barang: b.kode_barang,
    nama: b.nama,
    stok_fisik: b.stok_fisik,
    stok_minimum: b.stok_minimum,
  }));
}

// ─── Paket bundle ────────────────────────────────────────────────────────────

async function daftarBundle({ sertakanNonaktif = true } = {}) {
  const query = db('Bundle').select('*');
  if (!sertakanNonaktif) query.where('is_aktif', true);

  const bundles = await query.orderBy('nama');
  if (bundles.length === 0) return [];

  const komponen = await db('BundleItem')
    .join('Item', 'Item.item_id', 'BundleItem.item_id')
    .whereIn('BundleItem.bundle_id', bundles.map((b) => b.bundle_id))
    .select('BundleItem.bundle_id', 'BundleItem.item_id', 'BundleItem.kuantitas', 'Item.nama', 'Item.kode_barang');

  const perBundle = new Map();
  for (const k of komponen) {
    const id = Number(k.bundle_id);
    if (!perBundle.has(id)) perBundle.set(id, []);
    perBundle.get(id).push({
      item_id: String(k.item_id),
      kode_barang: k.kode_barang,
      nama: k.nama,
      kuantitas: k.kuantitas,
    });
  }

  return bundles.map((b) => ({
    bundle_id: String(b.bundle_id),
    nama: b.nama,
    deskripsi: b.deskripsi,
    harga_bundle: Number(b.harga_bundle),
    foto_url: b.foto_url,
    is_aktif: Boolean(b.is_aktif),
    komponen: perBundle.get(Number(b.bundle_id)) || [],
  }));
}

/** Komponen harus unik, ada, dan masih aktif; tanpa ini galat indeks muncul sebagai 500. */
async function periksaKomponen(trx, komponen) {
  const ids = komponen.map((k) => Number(k.item_id));
  if (new Set(ids).size !== ids.length) {
    throw new ConflictError('Satu alat hanya boleh muncul sekali dalam paket; naikkan jumlahnya.', 'KOMPONEN_GANDA');
  }
  const aktif = await trx('Item').whereIn('item_id', ids).where('is_aktif', true).select('item_id');
  if (aktif.length !== ids.length) {
    throw new ConflictError('Ada komponen yang tidak ditemukan atau sudah nonaktif.', 'KOMPONEN_TIDAK_VALID');
  }
}

/** REQ-4.3.6 — buat paket bundle beserta komposisinya. */
async function buatBundle({ nama, deskripsi, harga_bundle, foto_url, komponen }, aktorId) {
  return db.transaction(async (trx) => {
    await periksaKomponen(trx, komponen);
    const [bundleId] = await trx('Bundle').insert({
      nama,
      deskripsi: deskripsi || null,
      harga_bundle,
      foto_url: foto_url || null,
      is_aktif: true,
    });

    await trx('BundleItem').insert(
      komponen.map((k) => ({ bundle_id: bundleId, item_id: k.item_id, kuantitas: k.kuantitas }))
    );

    await catatAudit({
      trx,
      aksi: AKSI_AUDIT.PAKET_TAMBAH,
      entity: 'Bundle',
      entityId: bundleId,
      aktorId,
      sesudah: { nama, harga_bundle, jumlah_komponen: komponen.length },
    });

    return { bundle_id: String(bundleId), nama, harga_bundle };
  });
}

/** Ubah paket bundle; komposisi diganti seluruhnya bila dikirim. */
async function ubahBundle(bundleId, { komponen, ...perubahan }, aktorId) {
  return db.transaction(async (trx) => {
    const sebelum = await trx('Bundle').where({ bundle_id: bundleId }).first();
    if (!sebelum) throw new NotFoundError('Paket tidak ditemukan.');

    if (Array.isArray(komponen)) await periksaKomponen(trx, komponen);
    // Mengaktifkan lagi paket yang komponennya sudah nonaktif akan menjual alat yang tidak ada.
    if (perubahan.is_aktif && !komponen) {
      await periksaKomponen(trx, await trx('BundleItem').where({ bundle_id: bundleId }).select('item_id'));
    }

    if (Object.keys(perubahan).length > 0) {
      await trx('Bundle').where({ bundle_id: bundleId }).update({ ...perubahan, updated_at: trx.fn.now() });
    }

    if (Array.isArray(komponen)) {
      await trx('BundleItem').where({ bundle_id: bundleId }).del();
      if (komponen.length > 0) {
        await trx('BundleItem').insert(
          komponen.map((k) => ({ bundle_id: bundleId, item_id: k.item_id, kuantitas: k.kuantitas }))
        );
      }
    }

    await catatAudit({
      trx,
      aksi: AKSI_AUDIT.PAKET_UBAH,
      entity: 'Bundle',
      entityId: bundleId,
      aktorId,
      sebelum: { nama: sebelum.nama, harga_bundle: Number(sebelum.harga_bundle) },
      sesudah: perubahan,
    });

    return { bundle_id: String(bundleId) };
  });
}

module.exports = {
  daftarAlat,
  ambilAlat,
  riwayatAlat,
  tambahAlat,
  ubahAlat,
  hapusAlat,
  ubahKondisi,
  alatStokMenipis,
  daftarBundle,
  buatBundle,
  ubahBundle,
  formatAlat,
  PERAN,
  formatTanggal,
};
