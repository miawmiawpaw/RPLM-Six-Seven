/**
 * Denda keterlambatan, pengembalian, dan penyesuaian denda — REQ-4.5.x, REQ-4.7.1, REQ-4.7.5.
 * Bagian fungsi murni selalu jalan; bagian integrasi dilewati bila MySQL tidak menyala.
 * Database uji tersendiri karena node --test menjalankan berkas secara paralel.
 */
require('dotenv').config();
process.env.DB_NAME = `${(process.env.DB_NAME || 'rental_alat_camping').replace(/_test$/, '')}_denda_test`;
const dbUji = require('./helper/dbUji'); // harus paling awal: mengatur env sebelum src/ dimuat
const test = require('node:test');
const assert = require('node:assert');

const db = require('../src/config/database');
const app = require('../src/app');
const authService = require('../src/modules/auth/auth.service');
const handover = require('../src/modules/handover/handover.service');
const penalty = require('../src/modules/penalty/penalty.service');

const { hitungNominalDenda } = handover;

// ─── Fungsi murni ─────────────────────────────────────────────────────────────

test('denda hanya tarif per jam: dibulatkan ke atas per jam', () => {
  assert.equal(hitungNominalDenda(61, { perJam: 10000 }).nominal, 20000);
  assert.equal(hitungNominalDenda(0, { perJam: 10000 }).nominal, 0);
});

test('denda hanya tarif per hari: dibulatkan ke atas per hari', () => {
  assert.equal(hitungNominalDenda(1, { perHari: 50000 }).nominal, 50000);
  assert.equal(hitungNominalDenda(1441, { perHari: 50000 }).nominal, 100000);
});

test('denda dua tarif: hari penuh per hari + sisa jam per jam, sisa dibatasi satu hari', () => {
  const tarif = { perJam: 10000, perHari: 50000 };
  assert.equal(hitungNominalDenda(1440 + 90, tarif).nominal, 50000 + 20000); // 1 hari + 2 jam
  assert.equal(hitungNominalDenda(23 * 60, tarif).nominal, 50000); // 23 jam tidak melebihi 1 hari
  assert.equal(hitungNominalDenda(2 * 1440, tarif).nominal, 100000);
});

test('tanpa tarif: denda 0', () => {
  assert.equal(hitungNominalDenda(500, {}).nominal, 0);
});

// ─── Integrasi ────────────────────────────────────────────────────────────────

let siap = false;
let server;
let base;

test.before(async () => {
  siap = await dbUji.siapkan();
  if (!siap) return;
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
});

test.after(async () => {
  if (server) await new Promise((r) => server.close(r));
  if (siap) await dbUji.bersihkan();
  else await db.destroy();
});

const lewati = (t) => {
  if (!siap) t.skip('MySQL tidak tersedia');
  return !siap;
};

const kirim = async (jalur, { metode = 'GET', token, body } = {}) => {
  const res = await fetch(base + jalur, {
    method: metode,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};

const token = async (email, password) => (await authService.masuk({ email, password })).accessToken;

const tanggal = (selisihHari) => {
  const d = new Date(Date.now() + selisihHari * 86400000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(d);
};

/** Pesanan SEDANG_DISEWA yang sudah lewat tanggal selesai, 2 unit dari alat ber-stok 5. */
async function buatPesananTerlambat(kode) {
  const { category_id: kategori } = await db('Category').first();
  const [itemId] = await db('Item').insert({
    kode_barang: `UJI-${kode}`, nama: `Alat ${kode}`, category_id: kategori, stok_fisik: 5, tarif_harian: 20000,
  });
  const { user_id: userId } = await db('User').where({ email: 'admin@rentalcamping.test' }).first();
  const [orderId] = await db('Order').insert({
    kode_pesanan: `RAC-UJI-${kode}`, user_id: userId, tanggal_mulai: tanggal(-3), tanggal_selesai: tanggal(-2),
    status: 'SEDANG_DISEWA', total_sewa: 80000, total_akhir: 80000, batas_pembayaran: new Date(),
  });
  await db('StockReservation').insert({
    order_id: orderId, item_id: itemId, kuantitas: 2, tanggal_mulai: tanggal(-3), tanggal_selesai: tanggal(-2),
  });
  return { itemId, orderId };
}

test('checklist pengembalian menolak alat yang tidak ada di pesanan dan kuantitas berlebih', async (t) => {
  if (lewati(t)) return;
  const { itemId, orderId } = await buatPesananTerlambat('A');
  const { item_id: lain } = await db('Item').whereNot({ item_id: itemId }).first();

  await assert.rejects(
    () => handover.catatPengembalian({ orderId, petugasId: null, items: [{ item_id: lain, kuantitas: 1, kondisi: 'HILANG', kelengkapan: false }] }),
    { name: 'ValidationError' }
  );
  await assert.rejects(
    () => handover.catatPengembalian({ orderId, petugasId: null, items: [{ item_id: itemId, kuantitas: 3, kondisi: 'BAIK', kelengkapan: true }] }),
    { name: 'ValidationError' }
  );
  assert.equal((await db('Order').where({ order_id: orderId }).first()).status, 'SEDANG_DISEWA');
});

test('petugas tidak boleh mengisi waktu_kembali; admin tidak boleh waktu di masa depan', async (t) => {
  if (lewati(t)) return;
  const { itemId, orderId } = await buatPesananTerlambat('B');
  const items = [{ item_id: itemId, kuantitas: 2, kondisi: 'BAIK', kelengkapan: true }];

  const petugas = await token('petugas@rentalcamping.test', 'Petugas#12345');
  const r1 = await kirim(`/handover/${orderId}/return`, {
    metode: 'POST', token: petugas, body: { items, waktu_kembali: new Date().toISOString() },
  });
  assert.equal(r1.status, 403);

  const admin = await token('admin@rentalcamping.test', 'Admin#12345');
  const r2 = await kirim(`/handover/${orderId}/return`, {
    metode: 'POST', token: admin, body: { items, waktu_kembali: new Date(Date.now() + 3600000).toISOString() },
  });
  assert.equal(r2.status, 400);
});

test('unit hilang mengurangi stok_fisik saja; denda per hari dihitung; penyesuaian wajib beralasan', async (t) => {
  if (lewati(t)) return;
  const { itemId, orderId } = await buatPesananTerlambat('C');
  const { user_id: petugasId } = await db('User').where({ email: 'petugas@rentalcamping.test' }).first();

  const hasil = await handover.catatPengembalian({
    orderId, petugasId,
    items: [
      { item_id: itemId, kuantitas: 1, kondisi: 'HILANG', kelengkapan: false },
      { item_id: itemId, kuantitas: 1, kondisi: 'BAIK', kelengkapan: true },
    ],
  });

  const alat = await db('Item').where({ item_id: itemId }).first();
  assert.equal(alat.stok_fisik, 4);
  assert.equal(alat.status_kondisi, 'TERSEDIA', 'record alat tidak boleh ikut berstatus HILANG');

  // Seed hanya punya tarif DENDA_PER_HARI (50.000) dan GANTI_RUGI_DEFAULT (200.000).
  const denda = await penalty.dendaPesanan(orderId);
  const telat = denda.find((d) => d.tipe === 'DENDA_KETERLAMBATAN');
  assert.ok(telat && telat.nominal >= 50000, 'tarif per hari harus terpakai');
  const jumlah = denda.reduce((s, d) => s + d.nominal, 0);
  assert.equal(hasil.total_biaya_tambahan, jumlah);

  const admin = await token('admin@rentalcamping.test', 'Admin#12345');
  const tanpaAlasan = await kirim(`/penalty/${telat.penalty_id}/adjust`, {
    metode: 'PATCH', token: admin, body: { nominal: 0, alasan: '   ' },
  });
  assert.equal(tanpaAlasan.status, 400);

  const petugas = await token('petugas@rentalcamping.test', 'Petugas#12345');
  const olehPetugas = await kirim(`/penalty/${telat.penalty_id}/adjust`, {
    metode: 'PATCH', token: petugas, body: { nominal: 0, alasan: 'coba' },
  });
  assert.equal(olehPetugas.status, 403);

  const bebas = await kirim(`/penalty/${telat.penalty_id}/adjust`, {
    metode: 'PATCH', token: admin, body: { nominal: 0, alasan: 'Hujan badai, jalan ditutup.' },
  });
  assert.equal(bebas.status, 200);
  assert.equal(bebas.json.data.denda.status_pelunasan, 'LUNAS');
  assert.equal(bebas.json.data.denda.alasan_penyesuaian, 'Hujan badai, jalan ditutup.');

  const pesanan = await db('Order').where({ order_id: orderId }).first();
  assert.equal(Number(pesanan.total_biaya_tambahan), jumlah - telat.nominal);
  assert.equal(Number(pesanan.total_akhir), 80000 + jumlah - telat.nominal);
  assert.ok(await db('AuditLog').where({ aksi: 'DENDA_DISESUAIKAN', entity_id: telat.penalty_id }).first());
});

test('laporan: hanya pesanan terbayar, denda dihitung sekali, pemanfaatan = unit x hari', async (t) => {
  if (lewati(t)) return;
  const report = require('../src/modules/report/report.service');
  const { itemId, orderId } = await buatPesananTerlambat('D');
  // Pesanan belum dibayar dengan rentang sama tidak boleh ikut terhitung.
  const { user_id: userId } = await db('User').where({ email: 'admin@rentalcamping.test' }).first();
  const [belumBayar] = await db('Order').insert({
    kode_pesanan: 'RAC-UJI-D2', user_id: userId, tanggal_mulai: tanggal(-3), tanggal_selesai: tanggal(-2),
    status: 'MENUNGGU_PEMBAYARAN', total_sewa: 999000, total_akhir: 999000, batas_pembayaran: new Date(),
  });
  await db('StockReservation').insert({
    order_id: belumBayar, item_id: itemId, kuantitas: 3, tanggal_mulai: tanggal(-3), tanggal_selesai: tanggal(-2),
  });

  const periode = { dari: tanggal(-5), sampai: tanggal(0) };
  const pakai = await report.laporanPemanfaatan(periode);
  const baris = pakai.alat.find((a) => a.item_id === String(itemId));
  assert.equal(baris.hari_tersewa, 4, '2 unit x 2 hari, pesanan belum bayar diabaikan');

  const sebelum = await report.laporanPendapatan(periode);
  await db('Order').where({ order_id: orderId }).update({ total_biaya_tambahan: 30000, total_akhir: 110000 });
  await db('Penalty').insert({ order_id: orderId, tipe: 'DENDA_KETERLAMBATAN', durasi_terlambat_menit: 60, nominal: 30000 });
  const sesudah = await report.laporanPendapatan(periode);
  assert.equal(sesudah.total_keseluruhan - sebelum.total_keseluruhan, 30000, 'denda tidak boleh terhitung ganda');
  assert.equal(sesudah.pendapatan_sewa, sebelum.pendapatan_sewa);

  const dasbor = await report.ringkasanDashboard();
  assert.ok(dasbor.pendapatan_bulan_ini < 999000, 'pesanan belum dibayar bukan pendapatan');
});

// ─── Pembayaran denda online (REQ-4.7.4) ──────────────────────────────────────

const crypto = require('crypto');
const config = require('../src/config');
const paymentService = require('../src/modules/payment/payment.service');

const notifDenda = (kode, nominal, idTransaksi) => {
  const b = { order_id: `${kode}-DENDA-1700000000000`, status_code: '200', gross_amount: `${nominal}.00`, transaction_status: 'settlement', transaction_id: idTransaksi, payment_type: 'qris' };
  b.signature_key = crypto.createHash('sha512').update(`${b.order_id}${b.status_code}${b.gross_amount}${config.midtrans.serverKey}`).digest('hex');
  return Buffer.from(JSON.stringify(b));
};

async function buatPesananDikembalikan(kode, nominalDenda) {
  const { user_id: userId } = await db('User').where({ email: 'admin@rentalcamping.test' }).first();
  const [orderId] = await db('Order').insert({
    kode_pesanan: `RAC-UJI-${kode}`, user_id: userId, tanggal_mulai: tanggal(-3), tanggal_selesai: tanggal(-2),
    status: 'DIKEMBALIKAN', total_sewa: 80000, total_biaya_tambahan: nominalDenda, total_akhir: 80000 + nominalDenda, batas_pembayaran: new Date(),
  });
  await db('Penalty').insert({ order_id: orderId, tipe: 'DENDA_KETERLAMBATAN', nominal: nominalDenda, status_pelunasan: 'BELUM_LUNAS' });
  return { orderId, userId, kode: `RAC-UJI-${kode}` };
}

test('callback pembayaran denda melunasi denda tanpa mengubah status pesanan', async (t) => {
  if (lewati(t)) return;
  const { orderId, kode } = await buatPesananDikembalikan('P1', 30000);

  const hasil = await paymentService.tanganiNotifikasi({ rawBody: notifDenda(kode, 30000, 'tid-denda-1') });
  assert.equal(hasil.jenis, 'denda');
  assert.equal((await db('Penalty').where({ order_id: orderId }).first()).status_pelunasan, 'LUNAS');
  assert.equal((await db('Order').where({ order_id: orderId }).first()).status, 'DIKEMBALIKAN');

  // Callback ganda tidak mengubah apa pun.
  const ulang = await paymentService.tanganiNotifikasi({ rawBody: notifDenda(kode, 30000, 'tid-denda-1') });
  assert.equal(ulang.status, 'diabaikan');
});

test('callback denda dengan nominal kurang dari tunggakan tidak melunasi', async (t) => {
  if (lewati(t)) return;
  const { orderId, kode } = await buatPesananDikembalikan('P2', 30000);

  await paymentService.tanganiNotifikasi({ rawBody: notifDenda(kode, 10000, 'tid-denda-2') });
  assert.equal((await db('Penalty').where({ order_id: orderId }).first()).status_pelunasan, 'BELUM_LUNAS');
});

test('bayar denda ditolak bila pesanan belum dikembalikan atau tidak ada denda', async (t) => {
  if (lewati(t)) return;
  const { orderId: disewa, userId } = await buatPesananTerlambat('P3').then(async (r) => ({ ...r, userId: (await db('Order').where({ order_id: r.orderId }).first()).user_id }));
  await assert.rejects(() => paymentService.buatTransaksiDenda({ orderId: disewa, userId }), { code: 'DENDA_TIDAK_DAPAT_DIBAYAR' });

  const { orderId: bersih } = await buatPesananDikembalikan('P4', 30000);
  await db('Penalty').where({ order_id: bersih }).update({ status_pelunasan: 'LUNAS' });
  await assert.rejects(() => paymentService.buatTransaksiDenda({ orderId: bersih, userId }), { code: 'TIDAK_ADA_DENDA' });
});
