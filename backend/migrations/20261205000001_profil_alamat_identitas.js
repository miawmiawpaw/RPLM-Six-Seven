/** Data penyewa tambahan di profil (opsional). nomor_identitas = KTP/KTM, data pribadi. */
exports.up = (knex) =>
  knex.schema.alterTable('User', (t) => {
    t.string('alamat', 500).nullable();
    t.string('nomor_identitas', 32).nullable();
  });

exports.down = (knex) =>
  knex.schema.alterTable('User', (t) => {
    t.dropColumn('alamat');
    t.dropColumn('nomor_identitas');
  });
