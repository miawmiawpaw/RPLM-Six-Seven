/** Kerangka pemuatan: menjaga tinggi halaman dan tetap mengumumkan teksnya ke pembaca layar. */
export default function Rangka({ teks = 'Memuat…', baris = 4 }) {
  return (
    <div className="rangka" role="status">
      <span className="sr-only">{teks}</span>
      {Array.from({ length: baris }, (_, i) => <i key={i} aria-hidden="true" />)}
    </div>
  );
}
