/** Foto paket sewa berupa URL, sama seperti ItemMedia.url. */
exports.up = (knex) =>
  knex.schema.alterTable('Bundle', (t) => {
    t.string('foto_url', 500).nullable();
  });

exports.down = (knex) =>
  knex.schema.alterTable('Bundle', (t) => {
    t.dropColumn('foto_url');
  });
