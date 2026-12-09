const crypto = require('crypto');
const config = require('../../../config');
const { ForbiddenError } = require('../../../utils/errors');

/**
 * Penyedia pembayaran: Midtrans (ADR-11).
 *
 * Kontrak penyedia (dipakai payment.service.js; penyedia lain wajib memenuhinya):
 *   nama                                  string tampilan, dipakai di audit dan keterangan
 *   bacaNotifikasi({ rawBody, headers })  verifikasi keaslian lalu kembalikan notifikasi netral:
 *                                         { kodePesanan, idTransaksi, kunci, status, nominal, metode, keterangan, payload }
 *                                         `status` salah satu SUKSES | PENDING | GAGAL | KEDALUWARSA.
 *                                         `kunci` unik per kejadian, dipakai untuk idempotensi.
 *                                         Lempar ForbiddenError bila tidak asli.
 *   buatTransaksi({ pesanan, user, batasPembayaran })
 *                                         kembalikan { referensi, token, redirect_url }; transaksi gateway
 *                                         wajib kedaluwarsa paling lambat pada batasPembayaran (Date).
 *
 * CATATAN signature Midtrans:
 *   Midtrans TIDAK memakai header X-Signature. Signature dihitung dari nilai field body:
 *     sha512(order_id + status_code + gross_amount + ServerKey)
 *   Endpoint webhook didaftarkan SEBELUM express.json() dan memakai express.raw() (lihat src/app.js).
 */

const nama = 'Midtrans';

function verifikasiSignature({ orderId, statusCode, grossAmount, signatureKey }) {
  const bahan = `${orderId}${statusCode}${grossAmount}${config.midtrans.serverKey}`;
  const diharapkan = crypto.createHash('sha512').update(bahan).digest('hex');

  // Waktu tetap agar tidak dapat ditentukan lewat serangan pengukuran waktu.
  const a = Buffer.from(diharapkan, 'utf8');
  const b = Buffer.from(String(signatureKey || ''), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function parseBody(body) {
  if (Buffer.isBuffer(body)) return JSON.parse(body.toString('utf8'));
  if (typeof body === 'string') return JSON.parse(body);
  return body || {};
}

/** Peta status Midtrans ke status pembayaran internal. */
function petakanStatus(transactionStatus, fraudStatus) {
  switch (transactionStatus) {
    case 'capture':
      return fraudStatus === 'challenge' ? 'PENDING' : 'SUKSES';
    case 'settlement':
      return 'SUKSES';
    case 'pending':
      return 'PENDING';
    case 'deny':
    case 'cancel':
    case 'refund':
    case 'partial_refund':
      return 'GAGAL';
    case 'expire':
      return 'KEDALUWARSA';
    default:
      return 'PENDING';
  }
}

/**
 * Kunci idempotensi satu notifikasi. Midtrans memakai transaction_id yang SAMA untuk
 * seluruh siklus transaksi (pending lalu settlement), jadi transaction_id saja tidak
 * cukup: notifikasi settlement akan salah dianggap duplikat dari pending dan pesanan
 * tidak pernah menjadi DIBAYAR. Status ikut dalam kunci.
 */
function kunciIdempotensi({ transaction_id: id, transaction_status: status, fraud_status: fraud }) {
  return `${id}:${status}${fraud ? `/${fraud}` : ''}`.slice(0, 100);
}

function bacaNotifikasi({ rawBody }) {
  const body = parseBody(rawBody);

  if (
    !verifikasiSignature({
      orderId: body.order_id,
      statusCode: body.status_code,
      grossAmount: body.gross_amount,
      signatureKey: body.signature_key,
    })
  ) {
    // Jangan bocorkan alasan detail ke pemanggil — cukup tolak.
    throw new ForbiddenError('Signature notifikasi tidak valid.');
  }

  return {
    // order_id yang dikirim ke Midtrans adalah kode_pesanan kita, bukan transaction_id Midtrans.
    kodePesanan: body.order_id,
    idTransaksi: body.transaction_id,
    kunci: kunciIdempotensi(body),
    status: petakanStatus(body.transaction_status, body.fraud_status),
    nominal: Number(body.gross_amount),
    metode: body.payment_type || 'MIDTRANS',
    keterangan: `${body.transaction_status}${body.fraud_status ? `/${body.fraud_status}` : ''}`,
    payload: body,
  };
}

/**
 * Masa berlaku Snap dihitung dari SEKARANG sampai batas_pembayaran pesanan, agar VA tidak
 * dapat dibayar setelah scheduler menggagalkan pesanan. Dibulatkan ke bawah, minimal 1 menit.
 * @param {Date} batasPembayaran
 * @param {Date} [sekarang]
 */
function hitungKedaluwarsa(batasPembayaran, sekarang = new Date()) {
  const durasi = Math.max(1, Math.floor((batasPembayaran.getTime() - sekarang.getTime()) / 60000));
  // Format Midtrans: 'yyyy-MM-dd HH:mm:ss +0700' (WIB, tanpa DST).
  const wib = new Date(sekarang.getTime() + 7 * 3600000).toISOString().slice(0, 19).replace('T', ' ');
  return { start_time: `${wib} +0700`, unit: 'minute', duration: durasi };
}

/** Buat transaksi Snap lewat REST API (fetch bawaan Node 20+, tanpa SDK). */
async function buatTransaksi({ pesanan, user, batasPembayaran, externalId, nominal }) {
  const basisUrl = config.midtrans.isProduction
    ? 'https://app.midtrans.com/snap/v1/transactions'
    : 'https://app.sandbox.midtrans.com/snap/v1/transactions';

  const payload = {
    transaction_details: {
      order_id: externalId || pesanan.kode_pesanan,
      gross_amount: Math.round(nominal ?? pesanan.total_akhir),
    },
    customer_details: {
      first_name: user?.nama || 'Pelanggan',
      email: user?.email,
      phone: user?.nomor_telepon,
    },
    expiry: hitungKedaluwarsa(batasPembayaran),
  };

  const otorisasi = Buffer.from(`${config.midtrans.serverKey}:`).toString('base64');

  const respons = await fetch(basisUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Basic ${otorisasi}`,
    },
    body: JSON.stringify(payload),
  });

  const hasil = await respons.json();

  if (!respons.ok) {
    throw new Error(`Midtrans menolak permintaan: ${hasil.error_messages?.join(', ') || respons.status}`);
  }

  return { referensi: hasil.token, token: hasil.token, redirect_url: hasil.redirect_url };
}

module.exports = { nama, bacaNotifikasi, buatTransaksi, hitungKedaluwarsa, kunciIdempotensi, petakanStatus, verifikasiSignature };
