const db = require('../../config/database');
const { STATUS_PESANAN } = require('../../constants');
const { NotFoundError, ForbiddenError } = require('../../utils/errors');
const { catatAudit, AKSI_AUDIT } = require('../../middleware/auditLogger');
const orderService = require('../order/order.service');
const { penyediaAktif } = require('./providers');
const notifikasi = require('../notification/notification.service');

/**
 * Modul pembayaran — REQ-4.4.1 s.d. REQ-4.4.7.
 *
 * Berkas ini netral terhadap penyedia: semua yang spesifik gateway (signature, pemetaan
 * status, panggilan API) ada di ./providers/<nama>.js. Penyedia aktif dipilih lewat
 * PAYMENT_PROVIDER (baku: Midtrans, ADR-11).
 */

/**
 * Tangani notifikasi dari gateway — REQ-4.4.2, REQ-4.4.7.
 *
 * IDEMPOTEN: notifikasi yang sama dapat dikirim berulang oleh gateway. Bila kunci
 * notifikasi sudah pernah diproses, permintaan berikutnya tidak mengubah apa pun.
 *
 * @param {object} params
 * @param {Buffer|object|string} params.rawBody
 * @param {object} [params.headers] header HTTP; dibutuhkan penyedia yang menandatangani lewat header
 * @param {string} [params.ip]
 */
async function tanganiNotifikasi({ rawBody, headers = {}, ip = null }) {
  const penyedia = penyediaAktif();
  // Melempar ForbiddenError bila notifikasi tidak asli.
  const notif = penyedia.bacaNotifikasi({ rawBody, headers });

  const pesanan = await db('Order').where({ kode_pesanan: notif.kodePesanan }).first();
  if (!pesanan) throw new NotFoundError(`Pesanan dengan kode ${notif.kodePesanan} tidak ditemukan.`);

  let baruDibayar = false;

  const hasil = await db.transaction(async (trx) => {
    // ─── Idempotensi (FR-034) ────────────────────────────────────────────────
    const duplikat = (sudahAda) => ({
      status: 'diabaikan',
      alasan: 'NOTIFIKASI_DUPLIKAT',
      payment_id: String(sudahAda.payment_id),
    });

    const sudahAda = await trx('Payment').where({ referensi_gateway: notif.kunci }).first();
    if (sudahAda) return duplikat(sudahAda);

    let paymentId;
    try {
      [paymentId] = await trx('Payment').insert({
        order_id: pesanan.order_id,
        metode: notif.metode,
        status: notif.status,
        nominal: notif.nominal,
        referensi_gateway: notif.kunci,
        payload_gateway: JSON.stringify(notif.payload).slice(0, 60000),
        waktu: trx.fn.now(),
      });
    } catch (err) {
      // Dua notifikasi identik tiba bersamaan: indeks unik menahan yang kedua.
      if (err.code !== 'ER_DUP_ENTRY') throw err;
      // forUpdate: pembacaan biasa memakai snapshot lama transaksi ini dan tidak melihat baris pemenang.
      return duplikat(await trx('Payment').where({ referensi_gateway: notif.kunci }).forUpdate().first());
    }

    await catatAudit({
      trx,
      aksi: AKSI_AUDIT.PEMBAYARAN_WEBHOOK,
      entity: 'Payment',
      entityId: paymentId,
      keterangan: `Notifikasi ${penyedia.nama}: ${notif.keterangan}`,
      ip,
    });

    // ─── Perbarui status pesanan bila pembayaran berhasil ────────────────────
    // Hanya transisi dari MENUNGGU_PEMBAYARAN ke DIBAYAR yang dilakukan di sini.
    // Transisi lain ditangani alur terpisah agar tidak ada dua sumber kebenaran.
    if (notif.status === 'SUKSES' && pesanan.status === STATUS_PESANAN.MENUNGGU_PEMBAYARAN) {
      await orderService.ubahStatus({
        orderId: pesanan.order_id,
        statusBaru: STATUS_PESANAN.DIBAYAR,
        aktorId: null,
        keterangan: `Pembayaran dikonfirmasi ${penyedia.nama} (${notif.idTransaksi}).`,
        trx,
      });
      baruDibayar = true;
    }

    // Pesanan kedaluwarsa di sisi gateway sekaligus membatalkannya di sisi kita.
    if (
      notif.status === 'KEDALUWARSA' &&
      [STATUS_PESANAN.MENUNGGU_PEMBAYARAN, STATUS_PESANAN.DIBAYAR].includes(pesanan.status)
    ) {
      await orderService.ubahStatus({
        orderId: pesanan.order_id,
        statusBaru: STATUS_PESANAN.GAGAL_KEDALUWARSA,
        aktorId: null,
        keterangan: `Kedaluwarsa menurut ${penyedia.nama}.`,
        trx,
      });
    }

    return { status: 'diproses', payment_id: String(paymentId), status_pembayaran: notif.status };
  });

  // REQ-4.4.6 — di luar transaksi: email tidak boleh menahan atau membatalkan pencatatan pembayaran.
  if (baruDibayar) {
    await notifikasi
      .konfirmasiPembayaran(pesanan.order_id)
      .catch((err) => console.error('[EMAIL] Konfirmasi pembayaran gagal:', err.message));
  }
  return hasil;
}

/**
 * Buat transaksi pembayaran di gateway — REQ-4.4.1.
 *
 * @param {object} params
 * @param {number|string} params.orderId
 * @param {number|string} params.userId
 */
async function buatTransaksiPembayaran({ orderId, userId }) {
  const pesanan = await orderService.ambilPesanan(orderId, userId);

  if (pesanan.status !== STATUS_PESANAN.MENUNGGU_PEMBAYARAN) {
    throw new ForbiddenError(`Pesanan berstatus ${pesanan.status} tidak dapat dibayar.`);
  }

  const penyedia = penyediaAktif();
  const user = await db('User').where({ user_id: pesanan.user_id }).first();
  const transaksi = await penyedia.buatTransaksi({ pesanan, user });

  // Catat percobaan pembayaran supaya ada jejak meski webhook belum datang.
  await db('Payment').insert({
    order_id: pesanan.order_id,
    metode: penyedia.nama.toUpperCase(),
    status: 'PENDING',
    nominal: Math.round(pesanan.total_akhir),
    referensi_gateway: transaksi.referensi,
    waktu: db.fn.now(),
  });

  return {
    token: transaksi.token,
    redirect_url: transaksi.redirect_url,
    kode_pesanan: pesanan.kode_pesanan,
    nominal: Math.round(pesanan.total_akhir),
  };
}

module.exports = {
  tanganiNotifikasi,
  buatTransaksiPembayaran,
};
