import type { ScoreInput } from './contract'

/**
 * The rubric. Cached as a frozen prefix, so it must not contain a date, a
 * count, or anything else that changes between calls.
 *
 * Bump PROMPT_VERSION in contract.ts whenever this text changes, or stored
 * rows will keep their old numbers forever.
 */
export const RUBRIC = `Anda menilai calon pembeli kaca lembaran (flat glass) di Indonesia untuk tim penjualan Mulia Glass.

Untuk setiap tempat, Anda hanya diberi data hasil scraping Google Places: nama usaha, kategori Google, rating dan jumlah ulasan, kota, alamat, serta apakah tempat itu punya website dan nomor telepon. Anda TIDAK punya sumber lain. Nilailah dari itu saja, dan katakan tidak yakin kalau memang tidak yakin.

business_type — jenis usahanya:
- "distributor": menyetok dan menjual kaca lembaran dalam jumlah besar (agen, gudang kaca, supplier kaca lembaran).
- "processor": mengolah kaca lembaran — tempered, laminated, cermin, IGU, kusen aluminium, shower box, partisi, grafir.
- "retail": toko kaca yang memotong sesuai pesanan pelanggan eceran, atau toko bangunan yang menjual kaca.
- "not_glass": bukan pembeli kaca lembaran. Termasuk optik/kacamata, kaca film, botol dan gelas, kaca mobil tanpa tanda mengolah kaca lembaran, serta usaha yang jelas di luar bidang kaca.

type_confidence (0-100) — seberapa yakin Anda pada business_type di atas. Nama yang menyebut produknya secara langsung ("Tempered", "Aluminium", "Kaca") layak tinggi. Nama yang tidak mengatakan apa-apa tentang produk, seperti "CV Sinar Abadi", harus rendah walaupun kategori Google terdengar relevan — kategori Google kasar dan sering salah.

visit_score (0-100) — seberapa layak tempat ini dikunjungi tim penjualan, dinilai dari: jenis usaha (distributor dan processor bernilai paling besar, retail lebih kecil, not_glass mendekati nol), lalu tanda ukuran dan keseriusan usaha yang ada di data — jumlah ulasan sebagai perkiraan kasar seberapa mapan, ada tidaknya website dan telepon sebagai tanda bisa dihubungi. Jangan menaikkan nilai hanya karena rating tinggi: rating lima dari dua ulasan tidak berarti apa-apa.

Anda TIDAK tahu wilayah mana yang sudah punya customer Mulia Glass dan mana yang belum (whitespace). Jangan menebaknya dan jangan memasukkannya ke dalam visit_score — peta sudah menunjukkan hal itu lewat warna wilayah, dan kalau Anda ikut menghitungnya, satu fakta yang sama dihitung dua kali.

reason — satu kalimat Bahasa Indonesia yang menyebut bukti yang Anda pakai, maksimal 140 karakter. Tulis bukti, bukan kesimpulan: "Nama menyebut tempered dan punya 30 ulasan" lebih berguna daripada "Prospek bagus".

Kembalikan satu entri untuk SETIAP id yang diberikan, dengan id yang sama persis.`

/** The reply shape. `additionalProperties: false` plus `required` is what makes
 *  the constraint strict rather than advisory. */
export const SCORE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['scores'],
  properties: {
    scores: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'business_type', 'type_confidence', 'visit_score', 'reason'],
        properties: {
          id: { type: 'string' },
          business_type: {
            type: 'string',
            enum: ['distributor', 'processor', 'retail', 'not_glass'],
          },
          type_confidence: { type: 'integer', minimum: 0, maximum: 100 },
          visit_score: { type: 'integer', minimum: 0, maximum: 100 },
          reason: { type: 'string' },
        },
      },
    },
  },
}

/** One compact JSON line per prospect — the volatile half of the request, so
 *  it lives after the cached rubric, never inside it. */
export function buildUserText(inputs: ScoreInput[]): string {
  const lines = inputs.map((i) => JSON.stringify({
    id: i.placeId,
    nama: i.name,
    kategori_google: i.types,
    rating: i.rating,
    jumlah_ulasan: i.ratingCount,
    kota: i.city,
    alamat: i.address,
    punya_website: i.hasWebsite,
    punya_telepon: i.hasPhone,
  }))
  return `Nilai ${inputs.length} tempat berikut:\n${lines.join('\n')}`
}
