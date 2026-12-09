const config = require('../../../config');

/**
 * Daftar penyedia pembayaran. Menambah penyedia = berkas baru yang memenuhi kontrak di
 * providers/midtrans.js, lalu satu baris di sini. Pilihan aktif dari PAYMENT_PROVIDER.
 */
const DAFTAR = {
  xendit: () => require('./xendit'),
  midtrans: () => require('./midtrans'),
};

function penyediaAktif() {
  const muat = DAFTAR[config.payment.provider];
  if (!muat) {
    throw new Error(`PAYMENT_PROVIDER "${config.payment.provider}" tidak dikenal. Pilihan: ${Object.keys(DAFTAR).join(', ')}.`);
  }
  return muat();
}

module.exports = { penyediaAktif };
