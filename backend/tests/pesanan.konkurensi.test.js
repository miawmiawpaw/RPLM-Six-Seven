/**
 * Tes integrasi status pesanan vs pembayaran (ADR-10) terhadap MySQL asli.
 * Memakai database uji tersendiri agar tidak bertabrakan dengan alur-inti.test.js
 * (node --test menjalankan berkas secara paralel). Dilewati bila MySQL tidak menyala.
 */
require('dotenv').config();
process.env.DB_NAME = `${(process.env.DB_NAME || 'rental_alat_camping').replace(/_test$/, '')}_konkurensi_test`;
const dbUji = require('./helper/dbUji'); // harus sebelum src/
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');

const db = require('../src/config/database');
const config = require('../src/config');
const orderService = require('../src/modules/order/order.service');
const paymentService = require('../src/modules/payment/payment.service');
const { batalkanPesananKedaluwarsa } = require('../src/jobs/scheduler');
const { formatTanggal } = require('../src/utils/helpers');

let siap = false;
test.before(async () => {
  siap = await dbUji.siapkan();
});
test.after(async () => {
  if (siap) await dbUji.bersihkan();
  else await db.destroy();
});
const lewati = (t) => {
  if (!siap) t.skip('MySQL tidak tersedia');
  return !siap;
};

let nomor = 0;
const buatPengguna = async () => {
  const [id] = await db('User').insert({
    nama: 'Uji', email: `konkurensi${++nomor}@uji.test`, nomor_telepon: '0812000000', role: 'PELANGGAN',
    password_hash: 'x', status_verifikasi: 'AKTIF',
  });
  return id;
};
const buatAlat = async (stok = 1) => {
  const [id] = await db('Item').insert({ kode_barang: `UJI-K-${++nomor}`, nama: 'Alat uji', category_id: 1, stok_fisik: stok, tarif_harian: 10000 });
  return id;
};
const hariKe = (n) => formatTanggal(new Date(Date.now() + n * 86400000));
const pesan = (userId, baris) =>
  orderService.buatPesanan({ userId, barisKeranjang: [baris], tanggalMulai: hariKe(10), tanggalSelesai: hariKe(12) });
const pesanAlat = async () => pesan(await buatPengguna(), { tipe: 'ITEM', item_id: await buatAlat(), kuantitas: 1 });

const kirimNotifikasi = (p, tid, status) => {
  const jumlah = `${p.total_akhir}.00`;
  const signature_key = crypto.createHash('sha512').update(`${p.kode_pesanan}200${jumlah}${config.midtrans.serverKey}`).digest('hex');
  return paymentService.tanganiNotifikasi({
    rawBody: Buffer.from(JSON.stringify({
      order_id: p.kode_pesanan, status_code: '200', gross_amount: jumlah, signature_key,
      transaction_status: status, transaction_id: tid, payment_type: 'bank_transfer',
    })),
  });
};
const baris = async (orderId) => db('Order').where({ order_id: orderId }).first();
const reservasi = async (orderId) => (await db('StockReservation').where({ order_id: orderId }).first()).status;
const diam = async (fn) => {
  const w = console.warn;
  console.warn = () => {};
  try { return await fn(); } finally { console.warn = w; }
};

test('notifikasi expire yang terlambat tidak menggagalkan pesanan yang sudah DIBAYAR', async (t) => {
  if (lewati(t)) return;
  const p = await pesanAlat();
  await kirimNotifikasi(p, 'tid-telat', 'settlement');
  const hasil = await kirimNotifikasi(p, 'tid-telat', 'expire');
  assert.equal(hasil.status, 'diproses');
  assert.equal((await baris(p.order_id)).status, 'DIBAYAR');
  assert.equal(await reservasi(p.order_id), 'AKTIF');
  assert.equal((await db('Payment').where({ order_id: p.order_id }).count({ n: '*' }))[0].n, 2, 'notifikasi expire tetap tercatat');
});

test('pembayaran sukses untuk pesanan kedaluwarsa dicatat dan ditandai perlu refund', async (t) => {
  if (lewati(t)) return;
  const p = await pesanAlat();
  await db('Order').where({ order_id: p.order_id }).update({ batas_pembayaran: new Date(Date.now() - 60000) });
  await batalkanPesananKedaluwarsa();

  await diam(() => kirimNotifikasi(p, 'tid-refund', 'settlement'));
  assert.equal((await baris(p.order_id)).status, 'GAGAL_KEDALUWARSA');
  assert.equal(await reservasi(p.order_id), 'DILEPAS');
  assert.equal((await db('Payment').where({ order_id: p.order_id, status: 'SUKSES' })).length, 1);
  const audit = await db('AuditLog').where({ aksi: 'PEMBAYARAN_PERLU_REFUND', entity_id: String(p.order_id) });
  assert.equal(audit.length, 1);
});

test('auto-expire dan settlement bersamaan berakhir konsisten', async (t) => {
  if (lewati(t)) return;
  for (let i = 0; i < 5; i++) {
    const p = await pesanAlat();
    await Promise.allSettled([
      orderService.ubahStatus({ orderId: p.order_id, statusBaru: 'GAGAL_KEDALUWARSA', aktorId: null }),
      diam(() => kirimNotifikasi(p, `tid-balap-${i}`, 'settlement')),
    ]);
    const akhir = (await baris(p.order_id)).status;
    const res = await reservasi(p.order_id);
    const refund = await db('AuditLog').where({ aksi: 'PEMBAYARAN_PERLU_REFUND', entity_id: String(p.order_id) });
    if (akhir === 'DIBAYAR') {
      assert.equal(res, 'AKTIF');
      assert.equal(refund.length, 0);
    } else {
      assert.equal(akhir, 'GAGAL_KEDALUWARSA');
      assert.equal(res, 'DILEPAS');
      assert.equal(refund.length, 1, 'uang masuk ke pesanan gagal harus ditandai');
    }
  }
});

test('transisi ganda bersamaan: hanya satu yang berhasil', async (t) => {
  if (lewati(t)) return;
  const p = await pesanAlat();
  await kirimNotifikasi(p, 'tid-ganda', 'settlement');
  const hasil = await Promise.allSettled([
    orderService.ubahStatus({ orderId: p.order_id, statusBaru: 'DISIAPKAN', aktorId: null }),
    orderService.ubahStatus({ orderId: p.order_id, statusBaru: 'DISIAPKAN', aktorId: null }),
  ]);
  assert.equal(hasil.filter((h) => h.status === 'fulfilled').length, 1);
  assert.equal(hasil.find((h) => h.status === 'rejected').reason.name, 'ConflictError');
  const audit = await db('AuditLog').where({ aksi: 'PESANAN_STATUS', entity_id: String(p.order_id) });
  assert.equal(audit.filter((a) => a.nilai_baru.includes('DISIAPKAN')).length, 1);
});

test('buat pembayaran ditolak bila batas bayar lewat atau pesanan tidak menunggu pembayaran', async (t) => {
  if (lewati(t)) return;
  const p = await pesanAlat();
  await db('Order').where({ order_id: p.order_id }).update({ batas_pembayaran: new Date(Date.now() - 60000) });
  await assert.rejects(
    () => paymentService.buatTransaksiPembayaran({ orderId: p.order_id, userId: p.user_id }),
    { name: 'ConflictError', code: 'BATAS_PEMBAYARAN_LEWAT' }
  );

  const q = await pesanAlat();
  await orderService.batalkanPesanan({ orderId: q.order_id, userId: q.user_id });
  await assert.rejects(
    () => paymentService.buatTransaksiPembayaran({ orderId: q.order_id, userId: q.user_id }),
    { name: 'ConflictError', code: 'PESANAN_TIDAK_DAPAT_DIBAYAR' }
  );
  assert.equal((await db('Payment').whereIn('order_id', [p.order_id, q.order_id])).length, 0);
});

test('paket dengan stok komponen 1: checkout bersamaan hanya satu yang berhasil', async (t) => {
  if (lewati(t)) return;
  const komponen = await buatAlat(1);
  const [bundleId] = await db('Bundle').insert({ nama: 'Paket uji', harga_bundle: 20000 });
  await db('BundleItem').insert({ bundle_id: bundleId, item_id: komponen, kuantitas: 1 });

  for (let i = 0; i < 3; i++) {
    const tanggal = hariKe(40 + i * 5);
    const pengguna = await Promise.all([buatPengguna(), buatPengguna(), buatPengguna()]);
    const hasil = await Promise.allSettled(pengguna.map((userId) => orderService.buatPesanan({
      userId, barisKeranjang: [{ tipe: 'BUNDLE', bundle_id: bundleId, kuantitas: 1 }], tanggalMulai: tanggal, tanggalSelesai: tanggal,
    })));
    assert.equal(hasil.filter((h) => h.status === 'fulfilled').length, 1, hasil.map((h) => h.reason?.message).join());
    assert.ok(hasil.filter((h) => h.status === 'rejected').every((h) => h.reason.name === 'StockUnavailableError'));
  }
});
