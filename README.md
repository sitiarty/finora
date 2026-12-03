# Finora — Household Financial Management

*Own your finances.* Komitmen bulanan, bayaran, resit dan laporan isi rumah (MYR, Asia/Kuala_Lumpur, DD/MM/YYYY).

## Seni bina ringkas

- **App statik** (Next.js) — tiada server, tiada pangkalan data pelayan.
- **Data** disimpan dalam pelayar setiap peranti (IndexedDB) **dan** disegerak melalui fail peribadi `Finora/finora-data.json` dalam Google Drive anda (seperti `rekod.json` dalam Rekod Peribadi).
- **Resit & dokumen** dimuat naik ke Google Drive anda: `Finora/<Tahun>/<MM-Bulan>/<Kategori>/<Tarikh>_<Komitmen>_<Profil>_RM<Amaun>.<ext>`.
- **Log masuk Google** terus dari pelayar (Client ID sahaja, skop `drive.file` — Finora hanya boleh lihat fail yang ia cipta).
- **Share dari MAE / Galeri** → Finora (Web Share Target, Android Chrome).

## Jalankan secara local (PC)

```powershell
cd D:\KerjaMSC\ModuleSistemGitBaru\Finora-V1\finora
npm install
npm run dev          # http://localhost:3001   (atau: npm run dev -- -p 3003)
```

`.env.local` (tidak di-commit):
```
NEXT_PUBLIC_GOOGLE_CLIENT_ID=<client-id>.apps.googleusercontent.com
```
Origin `http://localhost:<port>` mesti ditambah di Google Cloud → Credentials → *Authorized JavaScript origins*.

Semak jenis: `npm run typecheck`. Jangan jalankan `npm run build` semasa `npm run dev` hidup (kedua-duanya guna folder `.next`).

## Hos di GitHub Pages (akses dari telefon)

1. Cipta repo GitHub baharu, cth. `finora`, kemudian push kod ini ke branch `main`.
2. GitHub → **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. GitHub → **Settings → Secrets and variables → Actions → Variables → New variable**: `GOOGLE_CLIENT_ID` = Client ID anda.
4. Google Cloud → **Credentials → Rekod Peribadi Web → Authorized JavaScript origins** → tambah `https://<username>.github.io` (jika belum ada).
5. Tunggu workflow **Deploy Finora to GitHub Pages** selesai (tab *Actions*). Alamat: `https://<username>.github.io/finora/`.
6. Di telefon (Chrome): buka alamat itu → menu ⋮ → **Add to Home screen / Install app** → buka Finora → **Log masuk Google**.

Build statik secara manual: `NEXT_PUBLIC_BASE_PATH=/finora npm run build:pages` → folder `out/`.

## Segerak telefon ⇄ PC

- Peranti pertama yang log masuk menyimpan datanya ke Drive. Peranti baharu **mengambil data dari Drive** (tiada pendua).
- Perubahan disegerak ±8 saat selepas disimpan, semasa app dibuka, dan dengan butang **Google Sync → Segerak sekarang**.
- Konflik: bagi setiap rekod, versi yang **terbaru** (`updatedAt`) disimpan. Padam juga disegerak (tombstone, disimpan 180 hari).
- Sesi Google tamat selepas ±1 jam (seperti Rekod Peribadi). Data baharu tetap disimpan dalam peranti dan disegerak bila log masuk semula.

## Keselamatan

- Repo hanya mengandungi **kod**. `.env.local`, backup, eksport, PDF/gambar dan data peribadi diabaikan oleh `.gitignore`.
- Client ID bukan rahsia (sama seperti Rekod Peribadi). Tiada client secret digunakan.
- Hanya akaun dalam **Google Auth Platform → Audience → Test users** boleh log masuk.
- Skop `drive.file`: Finora tidak boleh membaca fail Drive lain anda. Fail Drive kekal peribadi (tiada pautan awam).
- **Kunci PIN** (Tetapan) melindungi skrin app pada setiap peranti; ia tidak menyulitkan storan pelayar — kekalkan kunci skrin telefon.
- Backup manual: **Tetapan → Export backup penuh**.

## Migrasi data

IndexedDB `finora` skema v2. Data Finora V1 (`data/main`) dipindahkan secara automatik dan salinan asal dikekalkan.
