/**
 * Tes integrasi alur inti terhadap MySQL asli (database *_test, dibuat dan dihapus otomatis).
 * Dilewati bila MySQL tidak menyala.
 */
const dbUji = require('./helper/dbUji'); // harus paling awal: mengatur env sebelum src/ dimuat
const test = require('node:test');
const assert = require('node:assert');
const bcrypt = require('bcrypt');

const db = require('../src/config/database');
const authService = require('../src/modules/auth/auth.service');
const app = require('../src/app');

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

const buatPengguna = async (email, { status = 'AKTIF', password = 'Sandi#12345' } = {}) => {
  const [id] = await db('User').insert({
    nama: 'Pengguna Uji', email, nomor_telepon: '0812000000', role: 'PELANGGAN',
    password_hash: await bcrypt.hash(password, 4), status_verifikasi: status,
  });
  return id;
};

const kirim = async (jalur, { metode = 'GET', token, body } = {}) => {
  const res = await fetch(base + jalur, {
    method: metode,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};

// ─── Login ────────────────────────────────────────────────────────────────────

test('login berhasil mengembalikan token akses dan refresh yang berbeda jenis', async (t) => {
  if (lewati(t)) return;
  const { status, json } = await kirim('/auth/login', { metode: 'POST', body: { email: 'admin@rentalcamping.test', password: 'Admin#12345' } });
  assert.equal(status, 200);
  assert.ok(json.data.accessToken && json.data.refreshToken);
  assert.equal(json.data.pengguna.role, 'ADMIN');
  assert.equal(json.data.pengguna.password_hash, undefined, 'hash kata sandi tidak boleh keluar');
});

test('token akses membuka /auth/me, refresh token ditolak di rute yang sama', async (t) => {
  if (lewati(t)) return;
  const { json } = await kirim('/auth/login', { metode: 'POST', body: { email: 'admin@rentalcamping.test', password: 'Admin#12345' } });
  assert.equal((await kirim('/auth/me', { token: json.data.accessToken })).status, 200);
  assert.equal((await kirim('/auth/me', { token: json.data.refreshToken })).status, 401);
  assert.equal((await kirim('/auth/me')).status, 401);
});

test('kata sandi salah ditolak dengan pesan yang sama untuk email tak dikenal', async (t) => {
  if (lewati(t)) return;
  const salah = await kirim('/auth/login', { metode: 'POST', body: { email: 'admin@rentalcamping.test', password: 'Salah#12345' } });
  const tak = await kirim('/auth/login', { metode: 'POST', body: { email: 'tidak.ada@rentalcamping.test', password: 'Salah#12345' } });
  assert.equal(salah.status, 401);
  assert.equal(tak.status, 401);
  assert.ok(salah.json.message.startsWith('Email atau kata sandi salah.'));
  assert.ok(tak.json.message.startsWith('Email atau kata sandi salah.'));
});

test('akun belum terverifikasi tidak bisa masuk walau kata sandi benar', async (t) => {
  if (lewati(t)) return;
  await buatPengguna('belum@uji.test', { status: 'BELUM_VERIFIKASI' });
  await assert.rejects(() => authService.masuk({ email: 'belum@uji.test', password: 'Sandi#12345' }), { name: 'ForbiddenError' });
});

test('kirim ulang verifikasi: respons seragam, hanya akun BELUM_VERIFIKASI yang menerima email', async (t) => {
  if (lewati(t)) return;
  await buatPengguna('ulang@uji.test', { status: 'BELUM_VERIFIKASI' });

  // Mailer tanpa token mencetak email secara sinkron; tangkap untuk mengambil tautannya.
  const tercetak = [];
  const log = console.log;
  console.log = (...a) => tercetak.push(a.join(' '));
  let jawaban;
  try {
    // Lewat service, bukan HTTP: limiter /api/auth (20/15 menit) sudah hampir habis dipakai tes lain.
    jawaban = await Promise.all(
      ['ulang@uji.test', 'admin@rentalcamping.test', 'tidak.ada@uji.test'].map((e) => authService.kirimUlangVerifikasi(e))
    );
  } finally {
    console.log = log;
  }

  for (const j of jawaban) assert.deepEqual(j, jawaban[0], 'hasil tidak boleh membocorkan status akun');
  const email = tercetak.filter((s) => s.startsWith('[EMAIL-DEV]'));
  assert.equal(email.length, 1);
  assert.ok(email[0].includes('ke=ulang@uji.test'));

  const token = email[0].match(/token=(\S+)/)[1];
  const hasil = await authService.verifikasiEmail(token);
  assert.equal(hasil.pengguna.email_terverifikasi, true);
});

test('login akun belum terverifikasi memberi kode AKUN_BELUM_VERIFIKASI', async (t) => {
  if (lewati(t)) return;
  await buatPengguna('kode@uji.test', { status: 'BELUM_VERIFIKASI' });
  await assert.rejects(
    () => authService.masuk({ email: 'kode@uji.test', password: 'Sandi#12345' }),
    { name: 'ForbiddenError', statusCode: 403, code: 'AKUN_BELUM_VERIFIKASI' }
  );
});

test('akun terkunci setelah 5 kali gagal, bahkan dengan kata sandi benar', async (t) => {
  if (lewati(t)) return;
  await buatPengguna('kunci@uji.test');
  for (let i = 0; i < 5; i++) {
    await assert.rejects(() => authService.masuk({ email: 'kunci@uji.test', password: 'Salah#12345' }), { name: 'UnauthorizedError' });
  }
  await assert.rejects(() => authService.masuk({ email: 'kunci@uji.test', password: 'Sandi#12345' }), { name: 'ForbiddenError' });
});

// ─── Pesanan dan stok ─────────────────────────────────────────────────────────

const orderService = require('../src/modules/order/order.service');
const { formatTanggal } = require('../src/utils/helpers');

const hariKe = (n) => formatTanggal(new Date(Date.now() + n * 86400000));
const buatAlat = async (kode, stok, tarif = 10000) => {
  const [id] = await db('Item').insert({ kode_barang: kode, nama: kode, category_id: 1, stok_fisik: stok, tarif_harian: tarif });
  return id;
};
const pesan = (userId, itemId, kuantitas = 1, mulai = hariKe(10), selesai = hariKe(12)) =>
  orderService.buatPesanan({ userId, barisKeranjang: [{ tipe: 'ITEM', item_id: itemId, kuantitas }], tanggalMulai: mulai, tanggalSelesai: selesai });
const statusReservasi = async (orderId) => (await db('StockReservation').where({ order_id: orderId }).first()).status;

test('total pesanan = tarif x kuantitas x hari (tanggal selesai inklusif) dan stok terikat', async (t) => {
  if (lewati(t)) return;
  const user = await buatPengguna('total@uji.test');
  const alat = await buatAlat('UJI-TOTAL', 5, 10000);
  const p = await pesan(user, alat, 2); // hari ke-10 sampai ke-12 = 3 hari
  assert.equal(p.total_akhir, 60000);
  assert.equal(p.status, 'MENUNGGU_PEMBAYARAN');
  assert.equal(await statusReservasi(p.order_id), 'AKTIF');
});

test('stok habis pada tanggal yang beririsan ditolak, tanggal lain tetap bisa', async (t) => {
  if (lewati(t)) return;
  const user = await buatPengguna('stok@uji.test');
  const alat = await buatAlat('UJI-STOK', 1);
  await pesan(user, alat);
  await assert.rejects(() => pesan(user, alat), { name: 'StockUnavailableError' });
  await assert.doesNotReject(() => pesan(user, alat, 1, hariKe(20), hariKe(21)));
});

test('dua pesanan bersamaan untuk satu-satunya unit: tepat satu yang berhasil (tanpa double-booking)', async (t) => {
  if (lewati(t)) return;
  const a = await buatPengguna('balap-a@uji.test');
  const b = await buatPengguna('balap-b@uji.test');
  const alat = await buatAlat('UJI-BALAP', 1);
  const hasil = await Promise.allSettled([pesan(a, alat), pesan(b, alat)]);
  assert.equal(hasil.filter((h) => h.status === 'fulfilled').length, 1);
  const gagal = hasil.find((h) => h.status === 'rejected');
  assert.equal(gagal.reason.name, 'StockUnavailableError');
  assert.equal((await db('StockReservation').where({ item_id: alat, status: 'AKTIF' }).sum({ n: 'kuantitas' }))[0].n, 1);
});

test('tanggal mulai di masa lalu dan keranjang kosong ditolak', async (t) => {
  if (lewati(t)) return;
  const user = await buatPengguna('tanggal@uji.test');
  const alat = await buatAlat('UJI-TGL', 3);
  await assert.rejects(() => pesan(user, alat, 1, hariKe(-2), hariKe(1)), { code: 'TANGGAL_MULAI_MASA_LALU' });
  await assert.rejects(() => orderService.buatPesanan({ userId: user, barisKeranjang: [], tanggalMulai: hariKe(5), tanggalSelesai: hariKe(6) }), { code: 'KERANJANG_KOSONG' });
});

test('pembatalan oleh pelanggan melepas stok; orang lain tidak boleh membatalkan', async (t) => {
  if (lewati(t)) return;
  const pemilik = await buatPengguna('batal-a@uji.test');
  const lain = await buatPengguna('batal-b@uji.test');
  const alat = await buatAlat('UJI-BATAL', 1);
  const p = await pesan(pemilik, alat);
  await assert.rejects(() => orderService.batalkanPesanan({ orderId: p.order_id, userId: lain }), { name: 'ForbiddenError' });
  const batal = await orderService.batalkanPesanan({ orderId: p.order_id, userId: pemilik });
  assert.equal(batal.status, 'DIBATALKAN');
  assert.equal(await statusReservasi(p.order_id), 'DILEPAS');
  await assert.doesNotReject(() => pesan(lain, alat), 'unit yang dilepas harus bisa dipesan lagi');
});

test('stok dihitung per item: pesanan dua alat tidak mengacaukan sisa masing-masing', async (t) => {
  if (lewati(t)) return;
  const user = await buatPengguna('multi@uji.test');
  const a = await buatAlat('UJI-MULTI-A', 2);
  const b = await buatAlat('UJI-MULTI-B', 1);
  await orderService.buatPesanan({
    userId: user,
    barisKeranjang: [{ tipe: 'ITEM', item_id: a, kuantitas: 1 }, { tipe: 'ITEM', item_id: b, kuantitas: 1 }],
    tanggalMulai: hariKe(30), tanggalSelesai: hariKe(31),
  });
  await assert.doesNotReject(() => pesan(user, a, 1, hariKe(30), hariKe(31)), 'A masih punya 1 unit sisa');
  await assert.rejects(() => pesan(user, a, 1, hariKe(30), hariKe(31)), { name: 'StockUnavailableError' });
  await assert.rejects(() => pesan(user, b, 1, hariKe(30), hariKe(31)), { name: 'StockUnavailableError' });
});

// ─── Webhook pembayaran dan pembatalan otomatis ───────────────────────────────

const crypto = require('crypto');
const config = require('../src/config');
const paymentService = require('../src/modules/payment/payment.service');
const { batalkanPesananKedaluwarsa } = require('../src/jobs/scheduler');

const notifikasi = (kode, transactionId, status, jumlah) => {
  const statusCode = '200';
  const signature_key = crypto.createHash('sha512').update(`${kode}${statusCode}${jumlah}${config.midtrans.serverKey}`).digest('hex');
  return Buffer.from(JSON.stringify({
    order_id: kode, status_code: statusCode, gross_amount: jumlah, signature_key,
    transaction_status: status, transaction_id: transactionId, payment_type: 'qris',
  }));
};
const kirimNotifikasi = (p, tid, status) => paymentService.tanganiNotifikasi({ rawBody: notifikasi(p.kode_pesanan, tid, status, `${p.total_akhir}.00`) });
const statusPesanan = async (orderId) => (await db('Order').where({ order_id: orderId }).first()).status;

test('webhook: pending lalu settlement (transaction_id sama) membuat pesanan DIBAYAR', async (t) => {
  if (lewati(t)) return;
  const user = await buatPengguna('wh-a@uji.test');
  const p = await pesan(user, await buatAlat('UJI-WH-A', 1));
  assert.equal((await kirimNotifikasi(p, 'tid-a', 'pending')).status, 'diproses');
  assert.equal(await statusPesanan(p.order_id), 'MENUNGGU_PEMBAYARAN');
  assert.equal((await kirimNotifikasi(p, 'tid-a', 'settlement')).status, 'diproses');
  assert.equal(await statusPesanan(p.order_id), 'DIBAYAR');
  assert.equal((await kirimNotifikasi(p, 'tid-a', 'settlement')).status, 'diabaikan');
  assert.equal((await db('Payment').where({ order_id: p.order_id }).count({ n: '*' }))[0].n, 2);
});

test('webhook: dua notifikasi identik bersamaan hanya diproses sekali dan tidak error', async (t) => {
  if (lewati(t)) return;
  const user = await buatPengguna('wh-b@uji.test');
  const p = await pesan(user, await buatAlat('UJI-WH-B', 1));
  const hasil = await Promise.allSettled([kirimNotifikasi(p, 'tid-b', 'settlement'), kirimNotifikasi(p, 'tid-b', 'settlement')]);
  assert.ok(hasil.every((h) => h.status === 'fulfilled'), hasil.map((h) => h.reason?.message).join());
  assert.equal(hasil.filter((h) => h.value.status === 'diproses').length, 1);
  assert.equal((await db('Payment').where({ order_id: p.order_id }).count({ n: '*' }))[0].n, 1);
});

test('webhook: signature salah ditolak dan tidak mengubah apa pun', async (t) => {
  if (lewati(t)) return;
  const user = await buatPengguna('wh-c@uji.test');
  const p = await pesan(user, await buatAlat('UJI-WH-C', 1));
  const palsu = JSON.parse(notifikasi(p.kode_pesanan, 'tid-c', 'settlement', `${p.total_akhir}.00`));
  palsu.signature_key = 'palsu';
  await assert.rejects(() => paymentService.tanganiNotifikasi({ rawBody: Buffer.from(JSON.stringify(palsu)) }), { name: 'ForbiddenError' });
  assert.equal(await statusPesanan(p.order_id), 'MENUNGGU_PEMBAYARAN');
  assert.equal((await db('Payment').where({ order_id: p.order_id }).count({ n: '*' }))[0].n, 0);
});

test('pesanan lewat batas bayar dibatalkan otomatis dan stoknya bisa dipesan lagi', async (t) => {
  if (lewati(t)) return;
  const user = await buatPengguna('exp-a@uji.test');
  const lain = await buatPengguna('exp-b@uji.test');
  const alat = await buatAlat('UJI-EXP', 1);
  const p = await pesan(user, alat);
  await assert.rejects(() => pesan(lain, alat), { name: 'StockUnavailableError' });

  await db('Order').where({ order_id: p.order_id }).update({ batas_pembayaran: new Date(Date.now() - 60000) });
  assert.ok((await batalkanPesananKedaluwarsa()) >= 1);

  assert.equal(await statusPesanan(p.order_id), 'GAGAL_KEDALUWARSA');
  assert.equal(await statusReservasi(p.order_id), 'DILEPAS');
  await assert.doesNotReject(() => pesan(lain, alat));
});

test('pesanan yang sudah dibayar tidak ikut dibatalkan walau lewat batas bayar', async (t) => {
  if (lewati(t)) return;
  const user = await buatPengguna('exp-c@uji.test');
  const p = await pesan(user, await buatAlat('UJI-EXP-LUNAS', 1));
  await kirimNotifikasi(p, 'tid-lunas', 'settlement');
  await db('Order').where({ order_id: p.order_id }).update({ batas_pembayaran: new Date(Date.now() - 60000) });
  await batalkanPesananKedaluwarsa();
  assert.equal(await statusPesanan(p.order_id), 'DIBAYAR');
  assert.equal(await statusReservasi(p.order_id), 'AKTIF');
});

// ─── Profil ───────────────────────────────────────────────────────────────────

test('/auth/me menyertakan status verifikasi email dan tidak membocorkan hash', async (t) => {
  if (lewati(t)) return;
  const { json } = await kirim('/auth/login', { metode: 'POST', body: { email: 'admin@rentalcamping.test', password: 'Admin#12345' } });
  const me = await kirim('/auth/me', { token: json.data.accessToken });
  assert.equal(me.json.data.pengguna.email_terverifikasi, true);
  assert.equal(me.json.data.pengguna.password_hash, undefined);
});

test('PATCH /auth/me hanya mengubah nama dan telepon; kolom lain diabaikan', async (t) => {
  if (lewati(t)) return;
  await buatPengguna('profil@uji.test');
  const { json } = await kirim('/auth/login', { metode: 'POST', body: { email: 'profil@uji.test', password: 'Sandi#12345' } });
  const r = await kirim('/auth/me', { metode: 'PATCH', token: json.data.accessToken, body: { nama: 'Nama Baru', nomor_telepon: '081211112222', role: 'ADMIN' } });
  assert.equal(r.status, 200);
  assert.equal(r.json.data.pengguna.nama, 'Nama Baru');
  assert.equal(r.json.data.pengguna.role, 'PELANGGAN', 'peran tidak boleh bisa diubah sendiri');
});

test('alamat dan nomor identitas tersimpan, tidak ikut respons login, dan tidak ditulis mentah di audit', async (t) => {
  if (lewati(t)) return;
  const id = await buatPengguna('identitas@uji.test');
  const kredensial = { email: 'identitas@uji.test', password: 'Sandi#12345' };
  const { json } = await kirim('/auth/login', { metode: 'POST', body: kredensial });
  const token = json.data.accessToken;

  await kirim('/auth/me', { metode: 'PATCH', token, body: { alamat: 'Jl. Rimba 1', nomor_identitas: '3201234567890001' } });
  const me = (await kirim('/auth/me', { token })).json.data.pengguna;
  assert.equal(me.alamat, 'Jl. Rimba 1');
  assert.equal(me.nomor_identitas, '3201234567890001');

  const lagi = (await kirim('/auth/login', { metode: 'POST', body: kredensial })).json.data.pengguna;
  assert.equal(lagi.nomor_identitas, undefined);
  assert.equal(lagi.alamat, undefined);

  const audit = await db('AuditLog').where({ aktor_id: id });
  assert.ok(!JSON.stringify(audit).includes('3201234567890001'), 'nomor identitas bocor ke audit log');

  // Mengosongkan isian menyimpan NULL; karakter tak wajar ditolak.
  await kirim('/auth/me', { metode: 'PATCH', token, body: { alamat: '' } });
  assert.equal((await db('User').where({ user_id: id }).first()).alamat, null);
  assert.equal((await kirim('/auth/me', { metode: 'PATCH', token, body: { nomor_identitas: '<script>' } })).status, 400);
});

// ─── Inventaris (admin) ───────────────────────────────────────────────────────

// Login sekali saja: rute /auth dibatasi 20 permintaan per 15 menit.
let tokenTersimpan;
const tokenAdmin = async () =>
  (tokenTersimpan ||= (await kirim('/auth/login', { metode: 'POST', body: { email: 'admin@rentalcamping.test', password: 'Admin#12345' } })).json.data.accessToken);

test('admin menambah dan mengubah alat; kode ganda ditolak 409; pelanggan ditolak 403', async (t) => {
  if (lewati(t)) return;
  const token = await tokenAdmin();
  const body = { kode_barang: 'ADM-001', nama: 'Matras Uji', category_id: 1, stok_fisik: 4, stok_minimum: 1, tarif_harian: 12000 };
  const baru = await kirim('/inventory/items', { metode: 'POST', token, body });
  assert.equal(baru.status, 201);
  assert.equal(baru.json.data.item.category_id, '1');
  assert.equal((await kirim('/inventory/items', { metode: 'POST', token, body })).status, 409);

  const ubah = await kirim(`/inventory/items/${baru.json.data.item.item_id}`, { metode: 'PATCH', token, body: { tarif_harian: 15000 } });
  assert.equal(ubah.json.data.item.tarif_harian, 15000);
  assert.equal((await kirim(`/inventory/items/${baru.json.data.item.item_id}`, { metode: 'PATCH', token, body: { kode_barang: 'TND-001' } })).status, 409);

  await buatPengguna('bukan-admin@uji.test');
  const biasa = (await kirim('/auth/login', { metode: 'POST', body: { email: 'bukan-admin@uji.test', password: 'Sandi#12345' } })).json.data.accessToken;
  assert.equal((await kirim('/inventory/items', { metode: 'POST', token: biasa, body: { ...body, kode_barang: 'ADM-002' } })).status, 403);
});

test('alat yang terikat pesanan atau komponen paket tidak bisa dinonaktifkan', async (t) => {
  if (lewati(t)) return;
  const token = await tokenAdmin();
  const user = await buatPengguna('nonaktif@uji.test');
  const dipesan = await buatAlat('UJI-NONAKTIF', 2);
  const pesanan = await pesan(user, dipesan);
  const hapus = (id) => kirim(`/inventory/items/${id}`, { metode: 'DELETE', token });

  assert.equal((await hapus(dipesan)).json.code, 'ALAT_SEDANG_DIPAKAI');
  await orderService.batalkanPesanan({ orderId: pesanan.order_id, userId: user });
  assert.equal((await hapus(dipesan)).status, 200);

  const komponen = (await db('BundleItem').first()).item_id; // dari data seed
  assert.equal((await hapus(komponen)).json.code, 'ALAT_KOMPONEN_PAKET');
});

// ─── Notifikasi email ─────────────────────────────────────────────────────────

const { pengingatPengembalian } = require('../src/modules/notification/notification.service');
const logNotif = (jenis) => db('NotificationLog').where({ jenis });

test('konfirmasi pembayaran dikirim sekali, walau webhook berulang; tidak ada email saat pending', async (t) => {
  if (lewati(t)) return;
  assert.equal(config.mail.apiToken, '', 'tes tidak boleh memakai token email asli');
  const user = await buatPengguna('notif-bayar@uji.test');
  const p = await pesan(user, await buatAlat('UJI-NOTIF-A', 1));
  const jenis = `KONFIRMASI_BAYAR:${p.order_id}`;

  await kirimNotifikasi(p, 'tid-n', 'pending');
  assert.equal((await logNotif(jenis)).length, 0);
  await kirimNotifikasi(p, 'tid-n', 'settlement');
  await kirimNotifikasi(p, 'tid-n', 'settlement');
  const log = await logNotif(jenis);
  assert.equal(log.length, 1);
  assert.equal(log[0].tujuan, 'notif-bayar@uji.test');
  assert.equal(log[0].status_kirim, 'TERKIRIM');
});

test('pengingat hanya untuk sewa yang berakhir besok dan tidak terkirim dua kali', async (t) => {
  if (lewati(t)) return;
  const user = await buatPengguna('notif-ingat@uji.test');
  const alat = await buatAlat('UJI-NOTIF-B', 5);
  const besok = await pesan(user, alat, 1, hariKe(0), hariKe(1));
  const lusa = await pesan(user, alat, 1, hariKe(0), hariKe(2));
  const belumDiambil = await pesan(user, alat, 1, hariKe(0), hariKe(1));
  await db('Order').whereIn('order_id', [besok.order_id, lusa.order_id]).update({ status: 'SEDANG_DISEWA' });

  assert.equal(await pengingatPengembalian(), 1);
  assert.equal(await pengingatPengembalian(), 0, 'dijalankan ulang tidak mengirim lagi');
  assert.equal((await logNotif(`PENGINGAT_KEMBALI:${besok.order_id}`)).length, 1);
  assert.equal((await logNotif(`PENGINGAT_KEMBALI:${lusa.order_id}`)).length, 0);
  assert.equal((await logNotif(`PENGINGAT_KEMBALI:${belumDiambil.order_id}`)).length, 0);
});

// ─── Paket bundle (admin) ─────────────────────────────────────────────────────

test('admin merakit paket; komponen ganda, tak dikenal, atau kosong ditolak; stok komponen ikut terkunci', async (t) => {
  if (lewati(t)) return;
  const token = await tokenAdmin();
  const tenda = await buatAlat('PKT-TENDA', 1, 50000);
  const matras = await buatAlat('PKT-MATRAS', 2, 10000);
  const body = { nama: 'Paket Uji', harga_bundle: 55000, komponen: [{ item_id: tenda, kuantitas: 1 }, { item_id: matras, kuantitas: 2 }] };
  const kirimPaket = (b) => kirim('/inventory/bundles', { metode: 'POST', token, body: b });

  assert.equal((await kirimPaket({ ...body, komponen: [body.komponen[0], body.komponen[0]] })).json.code, 'KOMPONEN_GANDA');
  assert.equal((await kirimPaket({ ...body, komponen: [{ item_id: 999999, kuantitas: 1 }] })).json.code, 'KOMPONEN_TIDAK_VALID');

  const baru = await kirimPaket(body);
  assert.equal(baru.status, 201);
  const id = baru.json.data.bundle.bundle_id;
  assert.equal((await kirim(`/inventory/bundles/${id}`, { metode: 'PATCH', token, body: { komponen: [] } })).status, 400);

  const user = await buatPengguna('paket@uji.test');
  await orderService.buatPesanan({ userId: user, barisKeranjang: [{ tipe: 'BUNDLE', bundle_id: id, kuantitas: 1 }], tanggalMulai: hariKe(40), tanggalSelesai: hariKe(41) });
  await assert.rejects(() => pesan(user, tenda, 1, hariKe(40), hariKe(41)), { name: 'StockUnavailableError' });
  await assert.rejects(() => pesan(user, matras, 1, hariKe(40), hariKe(41)), { name: 'StockUnavailableError' });
});

test('paket tidak bisa diaktifkan lagi bila komponennya sudah nonaktif', async (t) => {
  if (lewati(t)) return;
  const token = await tokenAdmin();
  const alat = await buatAlat('PKT-LAMA', 1);
  const baru = await kirim('/inventory/bundles', { metode: 'POST', token, body: { nama: 'Paket Lama', harga_bundle: 5000, komponen: [{ item_id: alat, kuantitas: 1 }] } });
  const ubah = (b) => kirim(`/inventory/bundles/${baru.json.data.bundle.bundle_id}`, { metode: 'PATCH', token, body: b });

  assert.equal((await ubah({ is_aktif: false })).status, 200);
  assert.equal((await kirim(`/inventory/items/${alat}`, { metode: 'DELETE', token })).status, 200);
  assert.equal((await ubah({ is_aktif: true })).json.code, 'KOMPONEN_TIDAK_VALID');
});

// ─── Foto alat lewat URL (admin) ──────────────────────────────────────────────

test('admin menambah dan menghapus foto lewat URL; skema selain http(s) ditolak; katalog menampilkannya', async (t) => {
  if (lewati(t)) return;
  const token = await tokenAdmin();
  const alat = await buatAlat('UJI-FOTO', 1);
  const url = 'https://contoh.test/a.jpg';
  const tambah = (u, tkn = token) => kirim(`/media/item/${alat}`, { metode: 'POST', token: tkn, body: { url: u, tipe: 'FOTO' } });

  assert.equal((await tambah('javascript:alert(1)')).status, 400);
  assert.equal((await tambah(url, null)).status, 401);

  const baru = await tambah(url);
  assert.equal(baru.status, 201);
  assert.ok(JSON.stringify((await kirim(`/catalog/items/${alat}`)).json).includes(url));

  assert.equal((await kirim(`/media/${baru.json.data.media.media_id}`, { metode: 'DELETE', token })).status, 200);
  assert.equal((await kirim(`/media/item/${alat}`, { token })).json.data.length, 0);
});

// ─── Riwayat sewa per alat (REQ-4.3.4) ────────────────────────────────────────

test('riwayat alat memuat pesanan satuan dan lewat paket, tidak memuat pesanan alat lain', async (t) => {
  if (lewati(t)) return;
  const token = await tokenAdmin();
  const user = await buatPengguna('riwayat@uji.test');
  const alat = await buatAlat('UJI-RIWAYAT', 5);
  const lain = await buatAlat('UJI-RIWAYAT-LAIN', 5);
  const satuan = await pesan(user, alat, 2);
  await pesan(user, lain);
  const paket = await kirim('/inventory/bundles', { metode: 'POST', token, body: { nama: 'Paket Riwayat', harga_bundle: 5000, komponen: [{ item_id: alat, kuantitas: 1 }] } });
  const lewatPaket = await orderService.buatPesanan({ userId: user, barisKeranjang: [{ tipe: 'BUNDLE', bundle_id: paket.json.data.bundle.bundle_id, kuantitas: 1 }], tanggalMulai: hariKe(60), tanggalSelesai: hariKe(61) });

  const { status, json } = await kirim(`/inventory/items/${alat}/history`, { token });
  assert.equal(status, 200);
  assert.deepEqual(json.data.map((r) => [r.order_id, r.kuantitas]), [[String(lewatPaket.order_id), 1], [String(satuan.order_id), 2]]);
  assert.equal(json.data[0].tanggal_mulai, hariKe(60));
  assert.equal((await kirim('/inventory/items/999999/history', { token })).status, 404);
  assert.equal((await kirim(`/inventory/items/${alat}/history`)).status, 401);
});

test('alat nonaktif bisa diaktifkan lagi; PATCH tidak bisa dipakai untuk menonaktifkan', async (t) => {
  if (lewati(t)) return;
  const token = await tokenAdmin();
  const alat = await buatAlat('UJI-AKTIF', 1);
  const ubah = (body) => kirim(`/inventory/items/${alat}`, { metode: 'PATCH', token, body });

  assert.equal((await ubah({ is_aktif: false })).status, 400);
  await kirim(`/inventory/items/${alat}`, { metode: 'DELETE', token });
  const hasil = await ubah({ is_aktif: true });
  assert.equal(hasil.status, 200);
  assert.equal(hasil.json.data.item.is_aktif, true);
});

test('pencarian inventaris cocok dengan kode barang dan paginasi melaporkan total', async (t) => {
  if (lewati(t)) return;
  const token = await tokenAdmin();
  await buatAlat('CARI-KODE-1', 1);
  await buatAlat('CARI-KODE-2', 1);
  const { json } = await kirim('/inventory/items?q=CARI-KODE&batas=1&halaman=2', { token });
  assert.deepEqual(json.data.map((a) => a.kode_barang), ['CARI-KODE-2']);
  assert.equal(json.meta.total, 2);
});

// ─── Foto paket dan foto utama alat ───────────────────────────────────────────

test('foto paket tersimpan, tampil di katalog, bisa dikosongkan; URL tak aman ditolak', async (t) => {
  if (lewati(t)) return;
  const token = await tokenAdmin();
  const alat = await buatAlat('UJI-FOTOPKT', 3);
  const body = { nama: 'Paket Foto', harga_bundle: 5000, komponen: [{ item_id: alat, kuantitas: 1 }] };
  const buat = (foto_url) => kirim('/inventory/bundles', { metode: 'POST', token, body: { ...body, foto_url } });

  assert.equal((await buat('javascript:alert(1)')).status, 400);
  const id = (await buat('https://contoh.test/p.jpg')).json.data.bundle.bundle_id;
  const diKatalog = async () => (await kirim('/catalog/bundles')).json.data.find((b) => b.bundle_id === id).foto_url;
  assert.equal(await diKatalog(), 'https://contoh.test/p.jpg');
  await kirim(`/inventory/bundles/${id}`, { metode: 'PATCH', token, body: { foto_url: null } });
  assert.equal(await diKatalog(), null);
});

test('urutan foto alat bisa diubah sehingga foto pilihan menjadi yang pertama', async (t) => {
  if (lewati(t)) return;
  const token = await tokenAdmin();
  const alat = await buatAlat('UJI-URUTAN', 1);
  const tambah = async (n) => (await kirim(`/media/item/${alat}`, { metode: 'POST', token, body: { url: `https://contoh.test/${n}.jpg`, tipe: 'FOTO' } })).json.data.media.media_id;
  const a = await tambah('a');
  const b = await tambah('b');

  assert.equal((await kirim(`/media/item/${alat}/order`, { metode: 'PUT', token, body: { urutan: [b, a] } })).status, 200);
  assert.deepEqual((await kirim(`/media/item/${alat}`, { token })).json.data.map((m) => m.media_id), [b, a]);
});
