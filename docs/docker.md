# Menjalankan dengan Docker

Butuh Docker Engine / Docker Desktop (Linux containers) dan Docker Compose v2.
Build memerlukan internet untuk image Node, npm, dan Google Fonts.

## Langsung menggunakan data sekarang

Compose menghubungkan folder `./data` di samping `compose.yaml` ke `/app/data`
di container. Database `zonasi.db` beserta file WAL dan SHM langsung terbaca.
Tidak perlu seed atau copy database. Perubahan dari container juga tersimpan
langsung di folder lokal yang sama.

Hentikan dev server dan job lokal yang menulis database sebelum menjalankan:

```sh
docker compose up --build -d app
docker compose ps
docker compose logs --tail=100 app
```

Buka <http://localhost:3000>. Healthcheck memeriksa `/api/zones`, termasuk akses
database dan schema. Folder `data` wajib ada; Compose akan gagal jika foldernya
hilang, agar tidak diam-diam membuat folder kosong karena salah lokasi.

## Konfigurasi environment

Gunakan `.env` lokal yang sudah ada, atau buat dari `.env.example`.
Isi `AUTH_SECRET`, `CRON_SECRET`, dan `ADMIN_PASSWORD` sebelum menjalankan Compose.
Ganti password contoh `123` dengan password yang kuat. Buat masing-masing secret
dengan perintah berikut (jalankan dua kali untuk dua nilai berbeda):

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

`AUTH_SECRET` cukup dibuat **sekali**, lalu pakai nilai yang sama terus di setiap
release. Nilai ini yang menandatangani cookie login `/manage`; begitu diganti,
semua cookie yang sudah beredar tidak lagi sah dan semua operator harus login
ulang. Jadi kalau tiap release diminta login lagi, periksa dulu apakah nilainya
ikut berubah:

```sh
docker compose exec app printenv AUTH_SECRET
```

`ADMIN_USER` default `admin`. `GOOGLE_MAPS_API_KEY` dibutuhkan untuk scrape/geocode,
dan `ANTHROPIC_API_KEY` untuk Analis Pasar. Keduanya opsional untuk melihat peta.
`APP_PORT` opsional, default `3000`. MySQL hanya dipakai skrip import, bukan server.
Compose meneruskan environment saat runtime; `.env` dan database lokal tidak
masuk build context atau image.

Untuk akses `/manage` di server, gunakan reverse proxy dengan HTTPS: cookie login
production memakai atribut `Secure`, dan browser menolak menyimpan cookie `Secure`
yang datang lewat `http://` biasa (kecuali `localhost`) — akibatnya login seolah
berhasil lalu langsung dilempar kembali ke formnya. Kalau server internal belum
punya sertifikat, isi `ALLOW_INSECURE_SESSION_COOKIE=1` di `.env` supaya atribut
itu dilepas. Sadari harganya: cookie sesi dan password admin lewat jaringan dalam
keadaan terbuka, jadi pakai ini hanya di jaringan yang kamu percaya, dan
kosongkan kembali begitu HTTPS tersedia. Jalankan satu instance app untuk SQLite ini.
Di Linux, folder `data` dan file database harus dapat ditulis oleh user container
`node` (UID/GID 1000); atur ownership/permission folder host jika berbeda.

## Database baru (opsional)

Hanya untuk instalasi baru tanpa database: buat folder `data`, lalu jalankan seed.
Jangan jalankan seed untuk sekadar memakai database yang sudah lengkap.

```sh
mkdir data
docker compose --profile tools run --build --rm seed
docker compose up --build -d app
```

Seed membaca Excel MGF di repository dan menyinkronkan wilayah tanpa panggilan API
berbayar. Service seed menggunakan folder lokal yang sama dengan app.

## Pindah server, update, dan backup

Jika pindah server, hentikan semua penulis database lalu pindahkan seluruh folder
`data` bersama project dan `.env` ke server tujuan. Sertakan file WAL/SHM bila ada.
Bawa `.env` apa adanya — jangan dibuat ulang dari `.env.example`, karena
`AUTH_SECRET` baru berarti semua sesi login hangus.
Image Docker sendiri tidak membawa data lokal. Jangan menimpa database tujuan
yang masih berjalan atau mencampur file WAL/SHM dari database berbeda.

```sh
docker compose up --build -d app
docker compose down
```

`down` maupun `down -v` tidak menghapus folder bind mount `./data`.
Untuk backup konsisten, hentikan app dan semua job lokal yang menulis database,
salin seluruh folder `data` ke direktori backup baru, kemudian jalankan app lagi:

```sh
docker compose stop app
docker compose cp app:/app/data/. ./backup-data/
docker compose start app
```

Untuk restore, hentikan semua penulis database, simpan folder `data` lama sebagai
backup, lalu pulihkan seluruh isi backup ke folder `data` yang kosong.
