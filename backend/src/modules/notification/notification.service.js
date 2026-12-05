const db = require('../../config/database');
const config = require('../../config');
const { kirimEmail } = require('../../utils/mailer');
const { formatTanggal } = require('../../utils/helpers');
const { STATUS_PESANAN } = require('../../constants');

/**
 * Notifikasi email ke pelanggan — REQ-4.4.6 (konfirmasi pembayaran) dan REQ-4.5.5
 * (pengingat pengembalian). Setiap percobaan dicatat di NotificationLog.
 *
 * Kegagalan mengirim TIDAK PERNAH melempar galat: email tidak boleh menggagalkan
 * pembayaran atau job lain.
 */

const rupiah = (n) => `Rp ${Number(n).toLocaleString('id-ID')}`;

async function kirimDanCatat({ userId, jenis, to, subject, text }) {
  let galat = null;
  try {
    await kirimEmail({ to, subject, text });
  } catch (err) {
    galat = String(err.message).slice(0, 500);
    console.error(`[EMAIL] Gagal kirim ${jenis}:`, galat);
  }
  await db('NotificationLog').insert({
    user_id: userId,
    jenis,
    tujuan: to,
    status_kirim: galat ? 'GAGAL' : 'TERKIRIM',
    pesan_galat: galat,
  });
  return !galat;
}

const pesananDenganPemilik = () =>
  db('Order')
    .join('User', 'User.user_id', 'Order.user_id')
    .select('Order.order_id', 'Order.kode_pesanan', 'Order.tanggal_mulai', 'Order.tanggal_selesai', 'Order.total_akhir', 'User.user_id', 'User.email', 'User.nama');

/** REQ-4.4.6 — dipanggil sekali, saat pesanan berubah menjadi DIBAYAR. */
async function konfirmasiPembayaran(orderId) {
  const p = await pesananDenganPemilik().where('Order.order_id', orderId).first();
  if (!p) return false;
  return kirimDanCatat({
    userId: p.user_id,
    jenis: `KONFIRMASI_BAYAR:${p.order_id}`,
    to: p.email,
    subject: `Pembayaran diterima — ${p.kode_pesanan}`,
    text:
      `Halo ${p.nama},\n\nPembayaran untuk pesanan ${p.kode_pesanan} sudah kami terima.\n` +
      `Jadwal sewa: ${formatTanggal(p.tanggal_mulai)} s.d. ${formatTanggal(p.tanggal_selesai)}\n` +
      `Total: ${rupiah(p.total_akhir)}\n\nDetail pesanan: ${config.app.baseUrl}/pesanan-saya`,
  });
}

/**
 * REQ-4.5.5 — pengingat H-1 sebelum tanggal selesai (hari dihitung di WIB).
 * Pesanan yang pengingatnya sudah terkirim dilewati, jadi aman dijalankan ulang.
 * @returns {Promise<number>} jumlah email terkirim
 */
async function pengingatPengembalian(sekarang = new Date()) {
  const besok = formatTanggal(new Date(sekarang.getTime() + 86400000));
  const daftar = await pesananDenganPemilik()
    .where('Order.status', STATUS_PESANAN.SEDANG_DISEWA)
    .where('Order.tanggal_selesai', besok);

  let terkirim = 0;
  for (const p of daftar) {
    const jenis = `PENGINGAT_KEMBALI:${p.order_id}`;
    if (await db('NotificationLog').where({ jenis, status_kirim: 'TERKIRIM' }).first()) continue;
    const berhasil = await kirimDanCatat({
      userId: p.user_id,
      jenis,
      to: p.email,
      subject: `Pengingat pengembalian besok — ${p.kode_pesanan}`,
      text:
        `Halo ${p.nama},\n\nMasa sewa pesanan ${p.kode_pesanan} berakhir besok (${besok}).\n` +
        'Mohon kembalikan alat tepat waktu agar tidak dikenai denda keterlambatan.\n\n' +
        `Detail pesanan: ${config.app.baseUrl}/pesanan-saya`,
    });
    if (berhasil) terkirim += 1;
  }
  return terkirim;
}

module.exports = { konfirmasiPembayaran, pengingatPengembalian };
