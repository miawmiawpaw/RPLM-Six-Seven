const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'rahasia-uji-minimal-32-karakter-xxxxxxxx';
process.env.PAYMENT_PROVIDER = 'midtrans';
process.env.MIDTRANS_SERVER_KEY = process.env.MIDTRANS_SERVER_KEY || 'kunci-server-uji';
process.env.MIDTRANS_CLIENT_KEY = process.env.MIDTRANS_CLIENT_KEY || 'kunci-klien-uji';

const config = require('../src/config');
const midtrans = require('../src/modules/payment/providers/midtrans');
const xendit = require('../src/modules/payment/providers/xendit');
const { penyediaAktif } = require('../src/modules/payment/providers');

const notif = (status, extra = {}) => {
  const base = { order_id: 'RAC-1', status_code: '200', gross_amount: '50000.00', transaction_status: status, transaction_id: 'tid-1', payment_type: 'qris', ...extra };
  base.signature_key = crypto.createHash('sha512').update(`${base.order_id}${base.status_code}${base.gross_amount}${config.midtrans.serverKey}`).digest('hex');
  return Buffer.from(JSON.stringify(base));
};

test('penyedia mengikuti PAYMENT_PROVIDER dan nama yang tak dikenal ditolak dengan pesan jelas', () => {
  assert.equal(penyediaAktif().nama, 'Midtrans');
  config.payment.provider = 'xendit';
  assert.equal(penyediaAktif().nama, 'Xendit');
  config.payment.provider = 'tidak-ada';
  assert.throws(() => penyediaAktif(), /tidak dikenal.*xendit/);
  config.payment.provider = 'midtrans';
});

test('status Midtrans dipetakan ke status internal', () => {
  const peta = { settlement: 'SUKSES', capture: 'SUKSES', pending: 'PENDING', deny: 'GAGAL', cancel: 'GAGAL', expire: 'KEDALUWARSA' };
  for (const [dari, ke] of Object.entries(peta)) {
    assert.equal(midtrans.bacaNotifikasi({ rawBody: notif(dari) }).status, ke, dari);
  }
  assert.equal(midtrans.bacaNotifikasi({ rawBody: notif('capture', { fraud_status: 'challenge' }) }).status, 'PENDING');
});

test('notifikasi netral membawa kode pesanan, nominal angka, dan kunci idempotensi', () => {
  const n = midtrans.bacaNotifikasi({ rawBody: notif('settlement') });
  assert.equal(n.kodePesanan, 'RAC-1');
  assert.equal(n.nominal, 50000);
  assert.equal(n.kunci, 'tid-1:settlement');
});

test('notifikasi dengan signature palsu ditolak', () => {
  const palsu = JSON.parse(notif('settlement'));
  palsu.signature_key = 'palsu';
  assert.throws(() => midtrans.bacaNotifikasi({ rawBody: Buffer.from(JSON.stringify(palsu)) }), { name: 'ForbiddenError' });
});

test('masa berlaku Snap berakhir di batas_pembayaran, bukan 24 jam dari sekarang', () => {
  const sekarang = new Date('2026-12-09T03:00:30Z'); // 10:00:30 WIB
  const batas = new Date('2026-12-09T05:30:00Z'); // 12:30:00 WIB
  assert.deepEqual(midtrans.hitungKedaluwarsa(batas, sekarang), {
    start_time: '2026-12-09 10:00:30 +0700',
    unit: 'minute',
    duration: 149, // dibulatkan ke bawah: tidak boleh melewati batas
  });
  assert.equal(midtrans.hitungKedaluwarsa(new Date(sekarang.getTime() + 20000), sekarang).duration, 1, 'minimal 1 menit');
});

test('batas_pembayaran dari DB (string WIB) dibaca sebagai +07:00', () => {
  const { parseWaktuWib } = require('../src/modules/payment/payment.service');
  assert.equal(parseWaktuWib('2026-12-09 12:30:00').toISOString(), '2026-12-09T05:30:00.000Z');
});

// ─── Xendit ────────────────────────────────────────────────────────────────────
const notifXendit = (status, extra = {}) =>
  Buffer.from(JSON.stringify({ id: 'inv-1', external_id: 'RAC-1', status, amount: 50000, paid_amount: 50000, payment_channel: 'BCA', ...extra }));

test('Xendit: callback tanpa token yang benar ditolak', () => {
  config.xendit.callbackToken = 'token-uji';
  assert.throws(() => xendit.bacaNotifikasi({ rawBody: notifXendit('PAID'), headers: {} }), /Token callback/);
  assert.throws(() => xendit.bacaNotifikasi({ rawBody: notifXendit('PAID'), headers: { 'x-callback-token': 'salah' } }), /Token callback/);
});

test('Xendit: token kosong di konfigurasi tidak pernah lolos', () => {
  config.xendit.callbackToken = '';
  assert.throws(() => xendit.bacaNotifikasi({ rawBody: notifXendit('PAID'), headers: { 'x-callback-token': '' } }), /Token callback/);
});

test('Xendit: status dipetakan dan notifikasi netral memuat kode pesanan, nominal, dan kunci', () => {
  config.xendit.callbackToken = 'token-uji';
  const h = { 'x-callback-token': 'token-uji' };
  const peta = { PAID: 'SUKSES', SETTLED: 'SUKSES', EXPIRED: 'KEDALUWARSA', PENDING: 'PENDING' };
  for (const [dari, ke] of Object.entries(peta)) {
    assert.equal(xendit.bacaNotifikasi({ rawBody: notifXendit(dari), headers: h }).status, ke, dari);
  }
  const n = xendit.bacaNotifikasi({ rawBody: notifXendit('PAID'), headers: h });
  assert.equal(n.kodePesanan, 'RAC-1');
  assert.equal(n.nominal, 50000);
  assert.equal(n.kunci, 'inv-1:PAID');
  assert.notEqual(n.kunci, xendit.bacaNotifikasi({ rawBody: notifXendit('EXPIRED'), headers: h }).kunci);
});

test('Xendit: durasi invoice mengikuti batas pembayaran, minimal 60 detik', () => {
  const sekarang = new Date('2026-12-09T10:00:00Z');
  assert.equal(xendit.hitungDurasiDetik(new Date('2026-12-09T10:30:00Z'), sekarang), 1800);
  assert.equal(xendit.hitungDurasiDetik(new Date('2026-12-09T10:00:05Z'), sekarang), 60);
});
