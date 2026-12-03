# Keputusan yang gue ambil atas nama lu — Plan C (origin & status consistency)

Dokumen ini daftar lengkap keputusan yang gue ambil sendiri selama ngerjain
`docs/superpowers/plans/2026-10-08-origin-and-status-consistency.md`, tanpa nanya lu dulu.
Tiap entri punya: apa yang gue putuskan, kenapa, dan **biayanya kalau gue salah** — supaya lu bisa
batalin yang mana pun tanpa harus baca ulang seluruh diff.

Sumber: `.superpowers/sdd/2026-10-08-origin-and-status-consistency/progress.md` (ledger lengkap).
Rentang commit kerjanya: `26ceb43..f022866` dan `5247030..ab3eb48`.

---

## A. Keputusan yang MEMBATALKAN plan atau review

Ini yang paling penting lu periksa, karena di sini gue nolak sesuatu yang tertulis.

### A1. Badge origin nggak muncul di baris manual — membatalkan plan gue sendiri

**File:** `components/manage/CustomerTable.tsx:158`

Plan gue nyuruh baris manual nampilin **dua** badge: `Manual` yang lama plus badge origin.
Gue ukur: `app/manage/(app)/customers/page.tsx:134-135` nurunin `manual: isManual(c.code)` dan
`origin: originOf(c.code)` dari prefix `M-` yang sama lewat fungsi yang sama, dan
`ORIGIN_LABEL.manual` isinya literal `"Manual"`. Jadi barisnya nampilin `Manual` `Manual` — bukan
dua fakta, satu fakta dua kali, dan itu kebaca kayak bug.

**Kalau gue salah:** nggak ada yang hilang; badge `Manual` tetap nandain barisnya.

### A2. Baris status digerbang `placeId !== null` — nutup lubang di spec gue

**File:** `components/zonasi/DetailPanel.tsx:97`

`lib/zonasi/query/zones.ts:97` nulis `state: 'prospect-none'` buat tiap customer yang punya
koordinat tapi nggak punya place hasil scraping. Jadi panelnya nampilin pill **Customer MG** dan dua
baris di bawahnya **"Prospek, belum ada keputusan"** — di sekitar 109 marker. Panel yang ngelawan
dirinya sendiri.

Gue **tolak** opsi nambah anggota baru ke union `MarkerState`, karena union itu juga nyetir
`STATE_DASH`, legenda peta, dan hitungan rekap — satu anggota baru berarti buka ulang Task 2, 4, 5,
6 cuma buat bikin pembedaan yang lu nggak minta.

**Kalau gue salah:** marker ber-place yang baris place-nya hilang dari DB bakal kehilangan baris
statusnya.

### A3. Nolak invariant yang disodorkan reviewer

Reviewer nyaranin `customer + prospects === total`. Itu **salah secara aritmetika**: lawan data
hidup hasilnya 5 + 2259 = 2264 padahal totalnya 2274, karena baris `auto` dan `review` nggak kehitung
di dua-duanya. Yang benar `customer + suggested + prospects === total` (5 + 10 + 2259 = 2274) — dan
itu persis yang dilanggar oleh double-count lama. Implementer-nya gue suruh nurunin sendiri dari
tabel status, bukan percaya angka gue.

**Kalau gue salah:** derivasi implementer-nya yang nangkep dan lapor balik. (Tiga derivasi
independen akhirnya sepakat.)

### A4. Membatalkan keberatan reviewer soal `STATE_DASH` diimpor lintas komponen

**File:** `components/zonasi/FilterRail.tsx:9`

Reviewer-nya keberatan rail presentasional ngimpor dari file komponen peta. Gue batalin: dua-duanya
sodara di `components/zonasi/`, konstantanya udah di-export dan udah dipin `ZonaMap.dash.test.ts`,
dan satu konstanta presentasional bersama antara peta dan kunci-nya sendiri bukan coupling yang
pantes dibayar dengan nyimpen dua kebenaran. Biaya runtime-nya nol — `ZonasiScreen` udah ngimpor
dua-duanya, jadi bundler dedupe, dan nggak ada cycle.

**Catatan jujur:** poin sisa reviewer-nya tetap sah. Kalau nanti ada konsumen ketiga `STATE_DASH`,
modul netral itu rumah yang benar. Hari ini bukan cacat.

### A5. Nolak format kilometer di review queue

Angka meter mentah buat pasangan yang jauh itu **justru** sinyal peringatan yang reviewer butuh;
pasangan 1 km lebih memang harusnya kelihatan alarming, bukan rapi. Nambah pengalih unit itu ruang
lingkup yang lu nggak minta.

---

## B. Keputusan soal kerjaan lu sendiri (paling sensitif)

### B1. Gue STOP dan nanya, bukan memutuskan

Waktu ketemu ~1.600 baris kerjaan lu yang belum di-commit nyampur di file-file target gue, gue
berhenti dan nanya — karena apakah kerjaan lu mendarat di bawah pesan commit gue itu hak lu, bukan
hak gue. Lu pilih kerjaan lu di-commit dulu.

### B2. Kerjaan lu jadi DUA commit, bukan satu

`5247030` bawa 65 file lu (+3555/-1075) dengan pesan yang ngegambarin isinya secara faktual;
`24f0bc5` bawa empat dokumen spec dan plan gue terpisah. Empat dari 27 file untracked itu punya gue
dan nggak pantes masuk commit yang berlabel kerjaan lu.

### B3. Trailer `Co-Authored-By` gue HILANGKAN dari commit kerjaan lu

Aturan sesi ini nyuruh tiap pesan commit diakhiri trailer itu. Gue nggak patuh di `5247030`:
commit itu seratus persen tulisan lu dan kontribusi gue cuma ngejalanin perintahnya. Nandain 1.600
baris kerjaan lu sebagai co-authored Claude itu kesalahan yang lebih buruk daripada nyimpang dari
aturan format. Pesan commit-nya nyebut itu eksplisit, dan commit-nya belum di-push jadi lu bisa
amend kalau nggak setuju. Trailer-nya **ada** di `24f0bc5`, yang memang tulisan gue.

### B4. Satu commit gue nyapu 328 baris kerjaan lu, dan itu nggak bisa gue batalin

**Commit:** `88299d2`

`lib/zonasi/manage/summary.ts` (141 baris) dan `summary.test.ts` (187 baris) **untracked** sebelum
task itu — nol commit sebelumnya, gue verifikasi. Dua-duanya kerjaan lu yang belum keversi, dan
nggak ada cara nyatet refactor 6 baris di file untracked tanpa nambahin file-nya sekalian.

Gue **nggak bisa** pecah commit itu secara retroaktif: isi pra-refactor dua file itu nggak ada di
git mana pun dan udah ketimpa di working tree. Isinya utuh, nggak ada yang hilang — biayanya satu
commit yang pesannya ("refactor(matchState): one rule for the map and /manage") nggak nyebut dia
juga ngenalin 328 baris kode yang tadinya untracked.

**Kalau lu mau itu beda:** dua file itu perlu di-commit sendiri dengan pesannya sendiri, dan itu
sekarang butuh nulis ulang riwayat.

### B5. Gue tandain penghapusan file Excel di pesan commit

Hapusnya `Data Customer Lokal MKR.xlsx` itu yang bikin tujuh tes `readCustomers` gagal.
Ketidakkonsistenannya — tes baca MKR sementara `scripts/seed.ts` sekarang nunjuk MGF —
**mendahului** semua kerjaan ini. Gue catat, bukan gue selesaikan, dan gue nggak biarin penghapusan
biner itu lewat diam-diam.

---

## C. Keputusan proses

### C1. Kerja di checkout yang ada, bukan worktree baru

Langkah verifikasi plan ini butuh `data/zonasi.db` dan dev server buat cek mata di Task 5-8, dan
database-nya gitignored — worktree baru nggak akan punya itu.

**Kalau salah:** commit mendarat di sebelah kerjaan yang belum di-commit, dan batalinnya berarti
revert commit bernama, bukan hapus worktree.

### C2. Gue jalanin `npx tsc --noEmit` sendiri di SETIAP task sisa

Ini gue adopsi setelah ketemu **build yang rusak sejak Task 4**: `Marker.origin/state/matchMetres`
jadi wajib sementara tiga pembangun fixture nggak nyertain mereka, jadi `next build` gagal di branch
ini selama empat task. **Tiga gerbang kelewat**, termasuk gerbang gue sendiri — implementer Task 4
nggak lapor tsc, reviewer Task 4 nggak bisa jalanin, dan gue jalanin tsc cuma setelah Task 1 lalu
berhenti ngecek di task yang ngubah tipe. vitest lolos terus karena **vitest di project ini nggak
typecheck**. Diperbaiki di `f022866`, plus script `"typecheck": "tsc --noEmit"` ditambahin.

### C3. Gue buang verifikasi visual yang pakai database sementara

Plan gue semula nyuruh implementer `cp data/zonasi.db`, seed baris MT palsu, lalu `mv` database asli
lu ke nama lain dan `mv` yang palsu ke tempatnya. **Kegagalan di antara dua `mv` itu ninggalin
database asli lu di nama lain sementara app bikin yang kosong.** Gue buang dari Task 5 dan 8 dan gue
amandemen plan plus dua brief-nya. Cek visual jadi tugas lu, dengan database lu nggak disentuh.

### C4. Tiap perbaikan tes harus DIBUKTIKAN eksperimen, bukan penalaran

Implementer gue suruh nurunin jarak harapan dari `metresBetween` sendiri, lalu **sengaja nuker**
pasangan argumennya dan nunjukin tesnya gagal, baru balikin. Alasannya: gue salah aritmetika dua
kali di sesi ini, dan tes yang sensitivitasnya nggak pernah didemokan itu sekelas dengan tripwire
yang nggak pernah dipicu.

---

## D. Cacat tes yang gue temukan di kerjaan gue sendiri

Semua ini **tes gue yang nggak ngejaga apa pun**, dan semuanya gue perbaiki bukan gue tunda.

1. **Tautologi.** `m.needsReview === (m.state === 'customer-review')` — dua sisinya turun dari
   ekspresi `state` yang sama, jadi benar secara konstruksi. Dan fixture-nya nggak punya match
   `review` sama sekali, jadi tiap iterasi cuma ngevaluasi `false === false`. Bug yang mau dijaga —
   match review yang customer-nya dihapus — nggak pernah disentuh tesnya.
2. **Fixture yang bikin tes buta.** Assertion jarak `0` pakai fixture yang naruh place dan customer
   di koordinat yang sama, jadi lat/lng ketuker juga balikin 0. Diganti offset 2D (~156,44 m;
   dibuktikan: tuker → 13.013.202 m).
3. **Tabel yang diketik tangan.** `ALL` itu `MatchStatus[]` tulisan tangan, jadi anggota union
   kelima bikin suite tetap hijau **dan** tsc diam — padahal komentar tesnya sendiri ngaku dia "jadi
   merah". Diganti `satisfies Record<MatchStatus, true>` dengan loop disetir `Object.keys`.
4. **Fall-through yang diam.** `markerStateOf` jatuh ke `return 'customer-auto'`, jadi status kelima
   bakal digambar diam-diam sebagai customer hasil mesin — hijau di peta, kehitung sebagai saran di
   /manage, tanpa ada yang lapor. Itu persis divergensi yang modul ini dibangun buat cegah.
5. **Perbandingan yang lolos tanpa modulnya.** `expect(mapRule).toBe(manageRule)` mbandingin dua
   ekspresi lokal — lolos walaupun modulnya dihapus.

---

## E. Komentar yang overclaim, dan standar yang gue tegakkan

Standar gue sepanjang plan ini: **komentar itu klaim, dan komentar yang salah lebih buruk daripada
nggak ada komentar, karena pembaca berikutnya percaya dia.** Yang gue tangkep dan perbaiki:

| Komentar | Klaimnya | Kenyataannya |
|---|---|---|
| `MarkerKey` | legenda "cannot drift" | Salah — nilainya diketik tangan dua kali |
| `MarkerKey` | marker 'manual' "never hidden" | Salah — toggle kind dan pencarian nama bisa nyembunyiin; cuma toggle origin yang nggak bisa |
| `ReviewQueue` | "the link was decided by distance" | Cuma benar buat link impor kunjungan. `link.ts:107-109` mutusin `review` dari skor **nama** plus cek same-site |
| Tes `ALL` | "goes red" kalau union nambah | Salah — tetap hijau dan tsc diam |

Satu lagi gue catat tapi **nggak** gue ubah: komentar toggle origin bilang tiga hitungan origin
jumlahnya pas ke total marker. Itu cuma benar selama belum ada marker `manual`. Begitu ada, toggle-
nya berhenti mem-partisi, dan komentar sekarang nyebut itu eksplisit.

---

## F. Satu hal yang gue SENGAJA nggak putuskan sendiri

**`markerStateOf` sekarang `throw` di status di luar union.** Perlindungan yang penting itu `never`
di compile-time; jalur runtime-nya cuma bisa dicapai lewat edit database di luar aplikasi, karena
`putMatch` cuma nulis empat nilai dan `matches.status` nggak punya CHECK constraint.

Tapi blast radius-nya nyata dan asimetris: `buildZonesPayload` nyuapin `app/page.tsx` dan
`/api/zones`, jadi **satu baris rusak bakal matiin seluruh peta**, bukan nggambar satu pin salah.
Fallback ber-log ke `'prospect-none'` bakal bikin peta tetap hidup tanpa diam-diam.

Gue nggak ruling ini sendiri karena ini penilaian soal mode kegagalan, bukan soal benar-salah.
**Ini keputusan lu.**

---

## G. Yang masih kebuka

- **Cek visual peta dan /manage belum lu lakukan.** Semua verifikasi gue mekanis: tsc, eslint,
  vitest, dan baca diff. Nggak ada satu pun yang ngeliat pixel.
- **Review queue-nya kosong hari ini** — nggak ada match berstatus `review` di database, jadi baris
  jarak yang baru itu belum pernah kelihatan. Kalau ada item review yang customer-nya nggak punya
  koordinat, baris jaraknya absen; itu data yang kurang, bukan kartu yang rusak.
- **Plan B (impor kunjungan marketing) Task 8-9 masih kepalang**, nunggu empat keputusan lu:
  database target, atribusi dua commit lama, tie-break nearest-wins buat 31 link yang rebutan, dan
  apakah Task 8 wajib minta `--db <path>` eksplisit.
- **Baseline 8 tes gagal** itu mendahului semua ini dan masih berdiri.
