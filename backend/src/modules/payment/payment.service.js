const db = require('../../config/database');
const { STATUS_PESANAN } = require('../../constants');
const { NotFoundError, ConflictError } = require('../../utils/errors');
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

/** DATETIME dibaca sebagai string WIB tanpa zona (dateStrings + timezone +07:00 di config/database.js). */
function parseWaktuWib(nilai) {
  return nilai instanceof Date ? nilai : new Date(`${String(nilai).replace(' ', 'T')}+07:00`);
}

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

  let baruDibayar = false;
  let orderId = null;

  const hasil = await db.transaction(async (trx) => {
    // ADR-10: kunci baris Order lebih dulu; seluruh keputusan di bawah memakai baris terkunci ini
    // sehingga tidak berpacu dengan scheduler kedaluwarsa atau pembatalan pelanggan.
    const pesanan = await trx('Order').where({ kode_pesanan: notif.kodePesanan }).forUpdate().first();
    if (!pesanan) throw new NotFoundError(`Pesanan dengan kode ${notif.kodePesanan} tidak ditemukan.`);
    orderId = pesanan.order_id;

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

    // Uang masuk untuk pesanan yang sudah batal/kedaluwarsa (mis. VA dibayar setelah scheduler
    // jalan). Payment tetap tercatat; admin harus mengembalikan dana secara manual.
    if (
      notif.status === 'SUKSES' &&
      [STATUS_PESANAN.GAGAL_KEDALUWARSA, STATUS_PESANAN.DIBATALKAN].includes(pesanan.status)
    ) {
      await catatAudit({
        trx,
        aksi: AKSI_AUDIT.PEMBAYARAN_PERLU_REFUND,
        entity: 'Order',
        entityId: pesanan.order_id,
        sesudah: { payment_id: String(paymentId), nominal: notif.nominal, status_pesanan: pesanan.status },
        keterangan: `Pembayaran ${penyedia.nama} (${notif.idTransaksi}) diterima untuk pesanan ${pesanan.kode_pesanan} berstatus ${pesanan.status}. Perlu refund manual.`,
        ip,
      });
      // shortcut: belum ada email ke admin (tidak ada alamat admin di config), cukup audit + log.
      console.warn(
        `[PEMBAYARAN] PERLU REFUND: pesanan ${pesanan.kode_pesanan} (${pesanan.status}) menerima pembayaran ${notif.nominal} via ${notif.idTransaksi}.`
      );
    }

    // Pesanan kedaluwarsa di sisi gateway sekaligus membatalkannya di sisi kita — hanya bila
    // belum dibayar. Notifikasi expire yang datang terlambat tidak boleh menggagalkan pesanan lunas.
    if (notif.status === 'KEDALUWARSA' && pesanan.status === STATUS_PESANAN.MENUNGGU_PEMBAYARAN) {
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
      .konfirmasiPembayaran(orderId)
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
    throw new ConflictError(`Pesanan berstatus ${pesanan.status} tidak dapat dibayar.`, 'PESANAN_TIDAK_DAPAT_DIBAYAR');
  }
  const batasPembayaran = parseWaktuWib(pesanan.batas_pembayaran);
  if (!(batasPembayaran > new Date())) {
    throw new ConflictError(
      'Batas waktu pembayaran pesanan ini sudah lewat. Silakan buat pesanan baru.',
      'BATAS_PEMBAYARAN_LEWAT'
    );
  }

  const penyedia = penyediaAktif();
  const user = await db('User').where({ user_id: pesanan.user_id }).first();
  const transaksi = await penyedia.buatTransaksi({ pesanan, user, batasPembayaran });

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
  parseWaktuWib,
  tanganiNotifikasi,
  buatTransaksiPembayaran,
};
