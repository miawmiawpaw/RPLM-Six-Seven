const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'rahasia-uji-minimal-32-karakter-xxxxxxxx';
process.env.MIDTRANS_SERVER_KEY = process.env.MIDTRANS_SERVER_KEY || 'kunci-server-uji';
process.env.MIDTRANS_CLIENT_KEY = process.env.MIDTRANS_CLIENT_KEY || 'kunci-klien-uji';

const config = require('../src/config');
const midtrans = require('../src/modules/payment/providers/midtrans');
const { penyediaAktif } = require('../src/modules/payment/providers');

const notif = (status, extra = {}) => {
  const base = { order_id: 'RAC-1', status_code: '200', gross_amount: '50000.00', transaction_status: status, transaction_id: 'tid-1', payment_type: 'qris', ...extra };
  base.signature_key = crypto.createHash('sha512').update(`${base.order_id}${base.status_code}${base.gross_amount}${config.midtrans.serverKey}`).digest('hex');
  return Buffer.from(JSON.stringify(base));
};

test('penyedia baku adalah Midtrans dan nama yang tak dikenal ditolak dengan pesan jelas', () => {
  assert.equal(penyediaAktif().nama, 'Midtrans');
  config.payment.provider = 'tidak-ada';
  assert.throws(() => penyediaAktif(), /tidak dikenal.*midtrans/);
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
