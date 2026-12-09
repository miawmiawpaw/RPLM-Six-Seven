const crypto = require('crypto');
const config = require('../../../config');
const { ForbiddenError } = require('../../../utils/errors');

/**
 * Penyedia pembayaran: Xendit, Invoice API (ADR-11 revisi). Memenuhi kontrak di providers/midtrans.js.
 *
 * - buatTransaksi membuat invoice dan mengembalikan `invoice_url` (halaman bayar milik Xendit);
 *   frontend cukup mengarahkan pelanggan ke URL itu (tanpa token/popup).
 * - Callback diverifikasi lewat header `x-callback-token` (token statis dari dashboard Xendit),
 *   bukan tanda tangan body. `external_id` yang kita kirim = kode_pesanan.
 */

const nama = 'Xendit';
const URL_INVOICE = 'https://api.xendit.co/v2/invoices';

function tokenSama(diterima) {
  const a = Buffer.from(String(config.xendit.callbackToken), 'utf8');
  const b = Buffer.from(String(diterima || ''), 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function parseBody(body) {
  if (Buffer.isBuffer(body)) return JSON.parse(body.toString('utf8'));
  if (typeof body === 'string') return JSON.parse(body);
  return body || {};
}

/** Peta status invoice Xendit ke status pembayaran internal. */
function petakanStatus(status) {
  switch (status) {
    case 'PAID':
    case 'SETTLED':
      return 'SUKSES';
    case 'EXPIRED':
      return 'KEDALUWARSA';
    default:
      return 'PENDING';
  }
}

/** Status ikut dalam kunci agar PAID dan EXPIRED untuk invoice yang sama tidak dianggap duplikat. */
function kunciIdempotensi({ id, status }) {
  return `${id}:${status}`.slice(0, 100);
}

function bacaNotifikasi({ rawBody, headers = {} }) {
  if (!tokenSama(headers['x-callback-token'])) {
    throw new ForbiddenError('Token callback tidak valid.');
  }
  const body = parseBody(rawBody);

  return {
    kodePesanan: body.external_id,
    idTransaksi: body.id,
    kunci: kunciIdempotensi(body),
    status: petakanStatus(body.status),
    nominal: Number(body.paid_amount ?? body.amount),
    metode: body.payment_channel || body.payment_method || 'XENDIT',
    keterangan: String(body.status),
    payload: body,
  };
}

/** Masa berlaku invoice dalam detik sampai batas_pembayaran (minimal 60 detik, mengikuti batas Xendit). */
function hitungDurasiDetik(batasPembayaran, sekarang = new Date()) {
  return Math.max(60, Math.floor((batasPembayaran.getTime() - sekarang.getTime()) / 1000));
}

async function buatTransaksi({ pesanan, user, batasPembayaran, externalId, nominal, deskripsi }) {
  // externalId/nominal/deskripsi menggantikan bawaan pesanan (dipakai untuk membayar denda).
  const payload = {
    external_id: externalId || pesanan.kode_pesanan,
    amount: Math.round(nominal ?? pesanan.total_akhir),
    currency: 'IDR',
    description: deskripsi || `Sewa alat camping ${pesanan.kode_pesanan}`,
    payer_email: user?.email,
    invoice_duration: hitungDurasiDetik(batasPembayaran),
    success_redirect_url: `${config.app.baseUrl}/pesanan/${pesanan.order_id}`,
    failure_redirect_url: `${config.app.baseUrl}/pesanan/${pesanan.order_id}`,
  };

  const respons = await fetch(URL_INVOICE, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Basic ${Buffer.from(`${config.xendit.secretKey}:`).toString('base64')}`,
    },
    body: JSON.stringify(payload),
  });
  const hasil = await respons.json().catch(() => ({}));

  if (!respons.ok) {
    throw new Error(`Xendit menolak permintaan: ${hasil.message || hasil.error_code || respons.status}`);
  }
  // Payment PENDING memakai referensi invoice; kunci notifikasi (`id:STATUS`) berbeda sehingga tidak bentrok.
  return { referensi: `${hasil.id}:CREATED`, token: null, redirect_url: hasil.invoice_url };
}

module.exports = { nama, bacaNotifikasi, buatTransaksi, hitungDurasiDetik, kunciIdempotensi, petakanStatus };
