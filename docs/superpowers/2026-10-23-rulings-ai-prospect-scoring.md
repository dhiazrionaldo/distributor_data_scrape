# Keputusan yang saya ambil atas nama Anda — AI Prospect Scoring

Dokumen ini daftar lengkap keputusan yang saya ambil sendiri selama mengerjakan
`docs/superpowers/plans/2026-10-22-ai-prospect-scoring.md`, tanpa bertanya dulu.
Tiap entri punya: apa yang saya putuskan, kenapa, dan **biayanya kalau saya salah** —
supaya Anda bisa membatalkan yang mana pun tanpa membaca ulang seluruh diff.

Sumber lengkap: ledger SDD (sudah dihapus setelah pekerjaan selesai; isinya ada di sini).
Rentang commit: `1676015..aa58ad9`, 34 commit.

---

## A. Keputusan yang MEMBATALKAN rencana atau spec saya sendiri

Ini yang paling penting Anda periksa, karena di sini reviewer menang atas rencana yang saya tulis.

**A1. `clamp` menolak non-angka, bukan memaksanya jadi 0.** Kode di rencana saya
(`Number(value)`) mengubah `null`, `""`, `"   "` dan `[]` jadi `0` — jadi balasan
dengan `visit_score: null` akan tersimpan sebagai "skor 0, tidak layak dikunjungi",
penilaian yang tidak pernah dibuat model, tepat di batas yang tugasnya menolak itu.
**Biaya kalau salah:** API yang mengirim angka sebagai string akan membuat semua entri
dibuang dan prospeknya tampil "Belum dinilai AI" — terlihat, bukan angka yang salah diam-diam.

**A2. `minimum`/`maximum` dibuang dari skema.** Dokumentasi structured outputs menyatakan
batasan numerik **tidak didukung**, dan SDK hanya membuang kata kunci tak didukung dari
skema yang dia bangun sendiri — punya kita objek mentah, jadi akan sampai ke API apa adanya
dan berisiko 400 di panggilan berbayar pertama. **Biaya kalau salah:** nol saat jalan;
kita cuma kehilangan pemeriksaan sisi server yang parser sudah lakukan.

**A3. Himpunan customer dibangun dari tabel `customers`, bukan dari `matches`.**
Rencana saya membuat callback `customerExists` milik `markerStateOf` selalu benar, sehingga
aturan "customer-nya sudah dihapus" mati di modul ini sementara peta tetap menerapkannya —
tempat yang tertaut ke customer terhapus digambar sebagai prospek tapi tidak pernah dinilai,
selamanya, tanpa jejak. **Biaya kalau salah:** tidak ada yang ditemukan; itu input yang sama
dengan satu-satunya pemanggil lain (`zones.ts`).

**A4. `selectStale` tidak menyentuh baris dari rubrik yang lebih baru.** Komentar di rencana
menjanjikan itu, kodenya tidak. Build lama yang menilai ulang baris baru akan menulis
`promptVersion` turun, lalu deployment baru menilainya lagi — keduanya membayar tiap run,
selamanya. **Biaya kalau salah:** perubahan input di bawah baris rubrik-baru tetap basi
sampai deployment yang lebih baru jalan, yang memang tempatnya.

**A5. Tes "26 tempat → 2 panggilan" di rencana salah.** Limit default-nya 25, jadi 26
prospek basi itu satu batch. **Biaya kalau salah:** nol.

**A6. `scorePlaces` mencatat log yang spec-nya sendiri wajibkan.** Tabel penanganan error di
spec berbunyi "Logged, counted in failed, skipped"; kode rencana saya menelan error-nya lalu
memasang komentar yang mengklaim pemanggil yang mencatat. **Biaya kalau salah:** log server
berisik saat kunci salah — alternatifnya integrasi berbayar baru yang kegagalan pertamanya
cuma memberi angka tanpa sebab.

**A7. Hash memakai `ratingCount` yang di-bucket, dan `rating` dibuang dari hash.**
Keputusan tingkat spec, saya sendiri yang jawab. 98 → 99 ulasan di Google tidak mungkin
mengubah penilaian, tapi menandai baris basi dan ekor sapuan membayarnya lagi.
**Waktunya kritis:** perubahan ini membuat semua baris tersimpan jadi basi sekali — lima sen
dengan 25 baris, $4–5 setelah backfill penuh. **Biaya kalau salah:** perubahan ulasan yang
melintasi batas bucket tetap memicu penilaian ulang, dan sinyal "seberapa mapan" jadi lebih kasar.

---

## B. Keputusan soal uang

**B1. Ekor sapuan Pindai dibatasi 200 prospek dan hasilnya dicatat.** Sebelumnya tanpa batas
atas setiap tempat yang disapu, di balik dialog yang hanya menyebut biaya Places — sapuan penuh
pertama akan menambah $4–5 dan 35–40 menit di dalam klik yang dikonfirmasi $21,89, dengan kunci
sapuan tertahan dan tidak ada yang tercatat. Saya **menolak** opsi reviewer yang lain (menjahit
estimasi biaya kedua ke dialog Pindai): dengan cap ini biaya terburuknya puluhan sen melawan
$21,89, masih di dalam galat estimasi itu sendiri. **Biaya kalau salah:** sapuan besar
meninggalkan lebih banyak prospek untuk script, yang memang pembagian kerja di spec.

**B2. Jalur mahal berhenti jadi default diam-diam.** `npm run score` polos, `--force`, dan —
yang paling berbahaya — `npm run score --limit 5` tanpa `--` (npm menelan flag-nya, script
melihat nol argumen) semuanya sapuan penuh. Sekarang estimasi dicetak lebih dulu dan `--yes`
wajib untuk run tak terbatas atau `--force`. **Biaya kalau salah:** satu flag tambahan untuk
operator yang memang mau sapuan penuh.

**B3. Penjaga "satu penilaian sekaligus" pindah ke dalam `scorePlaces`.** Penjaga di klien
tidak bisa menghentikan server: saat browser menyerah setelah 60 detik, server tetap menilai
dan tetap membayar. Sekarang ketiga pemicu berbagi satu flag per-proses. **Biaya kalau salah:**
dua instance server tetap bisa tumpang-tindih, dan script di proses lain tidak melihat server.
Batas strukturalnya yang sebenarnya: plafon belanja fitur ini adalah jumlah prospek basi,
bukan jumlah klik.

**B4. Satu batch yang dibayar tapi tidak menghasilkan apa-apa sekarang bersuara dan berhenti.**
`stop_reason` dicatat, kegagalan tulis dibedakan dari kegagalan API, dan 3 batch kosong
beruntun menghentikan run. **Biaya kalau salah:** run berhenti lebih cepat dari yang Anda mau
saat ada gangguan sementara; sisanya tinggal dijalankan lagi.

**B5. `--force` sekarang menyebut harganya**, bukan cuma apa yang dia timpa.

---

## C. Keputusan soal kejujuran antarmuka

**C1. Tombol Refresh punya `title` yang menyebut klik itu berbayar.** Anda yang minta Refresh
ikut menilai; yang tidak Anda minta adalah tombol yang membelanjakan uang tanpa mengatakannya.

**C2. Komentar "Free: re-reads the database" di atas ScanControl diganti** — berhenti benar
begitu Refresh punya panggilan berbayar.

**C3. `scoredOn` menolak timestamp kosong.** `new Date(null)` adalah epoch yang sah, jadi
kartu bisa mencetak "1 Jan 1970" — tanggal karangan di salinan yang seluruh tugasnya jujur
bahwa ini tebakan mesin.

**C4. Tebakan kata kunci lama dilabeli "Perkiraan sistem".** Dua sumber, terpisah, tidak
pernah dilebur jadi satu klaim.

---

## D. Keputusan proses yang memperluas lingkup

**D1. Tidak pakai git worktree terpisah.** Branch `feat/analis-chat` bukan main, dan tugas UI
menumpang pekerjaan yang belum di-commit di tree ini. **Biaya kalau salah:** membatalkan fitur
ini berarti revert commit, bukan hapus worktree.

**D2. `vitest.setup.ts` menghapus `ANTHROPIC_API_KEY` dan `GOOGLE_MAPS_API_KEY` untuk seluruh
suite.** Sebelumnya `npm test` di mesin yang punya kunci — hampir semua mesin yang memakai
aplikasi ini — akan membangun klien sungguhan di ekor sapuan dan membelanjakan uang. Diperbaiki
di level suite, bukan satu file, supaya tes aman karena dia tes, bukan karena penulisnya ingat.
**Biaya kalau salah:** tes yang diam-diam bergantung pada kredensial asli sekarang gagal — itu
informasi yang kita mau.

**D3. Tiga commit memuat pekerjaan Anda yang belum di-commit** (`ZonasiScreen.tsx`,
`DetailPanel.tsx`, bagian "Marketing visits" di runbook). Staging interaktif tidak tersedia,
jadi saya pilih satu pesan commit yang menyebut campurannya terang-terangan daripada commit
campur yang diam. Isinya **tidak** saya hapus dari file. **Biaya kalau salah:** kalau Anda mau
terpisah, perlu interactive rebase.

---

## E. Yang masih terbuka — bukan cacat, tapi perlu Anda putuskan

1. **"Himalaya Abadi Marketing Gallery"** keluar sebagai `distributor` dengan keyakinan 35 dan
   alasan "nama tak sebut kaca". Keyakinan rendah itu rubrik yang jujur, tapi layak Anda lihat
   apakah nama tanpa kata kaca sebaiknya condong ke `not_glass`.
2. **Caption "bukan hasil verifikasi lapangan"** ada, tapi 11px dan muted — pembaca terburu-buru
   bisa melewatinya. Keputusan konten, bukan kode.
3. **Payload bertambah ~450KB** (string alasan untuk 2.315 prospek) di tiap muat peta.
4. **Lebar ponsel belum pernah dilihat manusia.** Terang, gelap, kartu berskor dan belum dinilai
   sudah saya verifikasi sendiri di aplikasi yang jalan.

## F. Cacat yang sudah ada sebelumnya — layak jadi isu sendiri

1. `lib/zonasi/scrape/runScrape.ts` memanggil `listMatches` setelah `startRun` dan **di luar**
   try sapuan, jadi error di situ mengunci sapuan ke 409 permanen. Komentar di `finishRun` yang
   bilang "always runs" belum benar-benar benar untuk seluruh fungsi.
2. `lib/zonasi/manage/records.ts` menghapus keras baris customer manual padahal
   `matches.customer_id` mereferensikannya tanpa `ON DELETE` dan foreign key menyala — menghapus
   customer manual yang punya match akan memunculkan constraint error.

## G. Kelemahan proses saya sendiri

Saya menyuruh tiap implementer menjalankan eslint atas **file sumber** yang dia ubah, tidak pernah
menyebut file tesnya. Akibatnya satu error `no-explicit-any` di `lib/zonasi/score/run.test.ts`
lolos dari sebelas review tugas, dan baru ketahuan di gelombang terakhir — itu pun karena
implementer-nya salah melaporkannya sebagai "pre-existing" dan saya memeriksa klaimnya.
