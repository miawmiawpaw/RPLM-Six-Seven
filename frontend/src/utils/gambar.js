/** Memastikan tautan benar-benar berupa gambar sebelum disimpan. */
export const bisaDimuat = (url) =>
  new Promise((ok, gagal) => {
    const gambar = new Image();
    gambar.onload = ok;
    gambar.onerror = () => gagal(new Error('Tautan itu tidak bisa dimuat sebagai gambar. Pakai alamat langsung ke berkas foto.'));
    gambar.src = url;
  });
