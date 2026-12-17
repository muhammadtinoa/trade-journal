# Deploy ke Cloudflare Workers

Fork ini bisa jalan di Cloudflare Workers tanpa server/disk sendiri. Seluruh jurnal
(akun, trade, catatan, lampiran, setting) disimpan di SQLite milik satu Durable Object
(`JournalStore`), yang permanen dan tersedia di paket gratis.

## Cara kerjanya

| File | Fungsi |
|---|---|
| `apps/web/cloudflare/worker.ts` | Entry Worker: cek cookie login (HMAC, sama dengan `src/server/auth.ts`), lalu teruskan semua request ke Durable Object `JournalStore`, yang menjalankan app Next.js (hasil OpenNext) |
| `apps/web/src/cloudflare/sqlite-shim.ts` | Pengganti `better-sqlite3` di build Cloudflare: API sinkron yang sama, tapi ke `ctx.storage.sql` milik Durable Object. Kode drizzle dan `bootstrap.ts` tidak perlu diubah |
| `apps/web/next.config.ts` | Saat `JOURNAL_TARGET=cloudflare`: `better-sqlite3` dibundel sebagai shim (bukan external) |
| `apps/web/src/server/attachment-data.ts` | Lampiran dipotong per 1,9 MB (tabel `attachment_chunks`), karena satu baris SQLite di Cloudflare maksimal 2 MB |
| `apps/web/wrangler.jsonc` | Nama Worker, binding Durable Object, aset statis |

Mode lokal biasa (`pnpm dev`, Docker) tetap memakai `better-sqlite3` dan file `data/journal.db` seperti upstream.

## Perintah

Semua dari `apps/web`:

```bash
pnpm cf:build     # build Next.js + OpenNext untuk Workers
pnpm cf:dev       # build lalu jalankan lokal di http://localhost:8787 (data di .wrangler/state)
pnpm cf:deploy    # build lalu deploy ke Cloudflare
```

`pnpm cf:dev` butuh `apps/web/.dev.vars` (tidak masuk git), misalnya:

```
JOURNAL_PASSWORD=passwordlokal
JOURNAL_SECRET=rahasialokal
```

## Secret produksi

- `JOURNAL_PASSWORD`: password login, wajib (tanpa ini Worker menjawab 503 ke semua request). Ganti: `npx wrangler secret put JOURNAL_PASSWORD`.
- `JOURNAL_SECRET`: kunci enkripsi API key AI / kredensial broker yang disimpan. **Jangan diganti atau
  hilang**: kalau berubah, kredensial yang sudah tersimpan tidak bisa dibuka lagi (harus diisi ulang).
- `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` (opsional): bisa juga diisi lewat Settings → AI.

Salinan secret produksi ada di `~/.config/trade-journal/cloudflare-secrets.json` (di luar repo).

## Batasan

- Lampiran disimpan di SQLite Durable Object (total storage gratis 5 GB, per objek 10 GB).
- Ukuran Worker hasil build sekitar 2,8 MB gzip; batas paket gratis 3 MB. Kalau nanti menambah
  library besar dan deploy ditolak karena ukuran, perlu Workers Paid (batas 10 MB).
- Semua request dilayani satu Durable Object secara bergiliran; cukup untuk jurnal satu orang.
- Backup: Settings/Export di app (CSV/JSON). Durable Object juga punya Point-in-Time Recovery 30 hari.

## Update dari upstream LuxAlgo

```bash
git fetch upstream
git merge upstream/main     # selesaikan konflik bila ada, lalu
cd apps/web && pnpm cf:deploy
```

Tabel/kolom baru dari upstream otomatis dibuat oleh `bootstrap.ts` saat request pertama.
