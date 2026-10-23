/**
 * Judge every prospect that has no judgement yet.
 *
 *   npm run score                       score all stale prospects
 *   npm run score -- --province=jawa-barat
 *   npm run score -- --limit 100        stop after 100
 *   npm run score -- --force            re-score rows that are not stale
 *   npm run score -- --yes              confirm a pass nothing narrows
 *
 * Exists because the Refresh button scores one batch per click: the 2,315
 * prospects already in the database would otherwise take 93 clicks.
 *
 * Costs real money — roughly $4-5 for a full pass at Opus 5.5 rates. It spends
 * nothing on a prospect that is already judged — except under --force, which
 * pays full price again for prospects that are already judged.
 *
 * A pass that nothing narrows (no --limit, no --province, or any --force) is
 * refused without --yes. `npm run score --limit 5` (no `--`) makes npm swallow
 * the flag, and this script then sees no arguments at all.
 */
import Anthropic from '@anthropic-ai/sdk'
import { openDb, migrate, listPlaces } from '@/lib/zonasi/db/repository'
import { scorePlaces, countStale } from '@/lib/zonasi/score/run'

const nf = new Intl.NumberFormat('id-ID')

function fail(message: string): void {
  console.error(message)
  process.exitCode = 1
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const force = args.includes('--force')
  const yes = args.includes('--yes')
  const provinceArg = args.find((a) => a.startsWith('--province='))
  const province = provinceArg ? provinceArg.slice('--province='.length) : null
  const limitIdx = args.indexOf('--limit')

  // Refuse anything unrecognised before any money can move. A typo such as
  // `--limit=10` or `--provinsi=x` would otherwise be ignored and turn into an
  // unbounded, unfiltered pass over every prospect.
  const consumed = new Set<number>()
  if (limitIdx >= 0) consumed.add(limitIdx + 1)
  const unknown = args.filter((a, i) =>
    !consumed.has(i) && a !== '--force' && a !== '--yes' && a !== '--limit' && !a.startsWith('--province='))
  if (unknown.length) {
    fail(`Argumen tidak dikenal: ${unknown.join(' ')}. ` +
         'Yang tersedia: --province=<kode>, --limit <n>, --force, --yes. Tidak ada yang dinilai.')
    return
  }
  if (provinceArg && !province) {
    fail('--province= kosong. Isi kodenya, mis. --province=jawa-barat. Tidak ada yang dinilai.')
    return
  }

  // Number('abc') is NaN, and the stale-selection cap `length >= NaN` is never
  // true — a bad --limit would silently become a pass over every prospect.
  let limit = Number.MAX_SAFE_INTEGER
  if (limitIdx >= 0) {
    const raw = args[limitIdx + 1]
    const n = Number(raw)
    if (raw === undefined || raw.trim() === '' || !Number.isInteger(n) || n <= 0) {
      fail(`--limit harus bilangan bulat lebih dari 0 (diterima: "${raw ?? ''}"). Tidak ada yang dinilai.`)
      return
    }
    limit = n
  }

  if (!process.env.ANTHROPIC_API_KEY) {
    fail('ANTHROPIC_API_KEY belum diisi di .env — tidak ada yang dinilai.')
    return
  }

  const db = openDb()
  migrate(db)

  const only = province
    ? new Set(listPlaces(db).filter((p) => p.provinceCode === province).map((p) => p.placeId))
    : undefined

  if (only && only.size === 0) {
    fail(`Tidak ada tempat di provinsi "${province}".`)
    return
  }

  const stale = countStale(db, { only, force })
  const n = Math.min(stale, limit)

  // Narrowed means --limit, or --province without --force. --force pays again
  // for judged rows, so even a narrowed forced pass needs the explicit yes.
  const narrowed = !force && (limitIdx >= 0 || province !== null)
  if (n > 0 && !narrowed && !yes) {
    fail(force
      ? 'Tidak dijalankan: --force menilai ulang dan membayar penuh lagi. Tambahkan --yes untuk melanjutkan.'
      : 'Tidak dijalankan: tidak ada --limit atau --province yang membatasi. ' +
        'Tambahkan --yes untuk menilai semuanya, atau --limit <n> / --province=<kode> untuk membatasi.')
    return
  }
  // Quoted only once the run is going ahead: a refusal never names a price.
  // Per-prospect rates from the ~$4-5 per 2,315 full pass.
  console.log(`akan menilai ${nf.format(n)} prospek — perkiraan ` +
              `$${(n * 0.0017).toFixed(2)}-${(n * 0.0022).toFixed(2)}`)
  if (n === 0) {
    console.log('selesai — tidak ada yang perlu dinilai.')
    return
  }

  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })

  const result = await scorePlaces({
    client: client.messages,
    db,
    // Always explicit: scorePlaces falls back to one 25-row batch when omitted.
    limit,
    only,
    force,
    onBatch: (done, total) => {
      process.stdout.write(`\r  dinilai ${nf.format(done)}/${nf.format(total)}`)
    },
  })

  process.stdout.write('\n')
  if (result.skipped) {
    // Another scoring run in this process held the guard; nothing was spent.
    fail('Penilaian lain sedang berjalan — tidak ada yang dinilai.')
    return
  }
  console.log(`selesai — ${nf.format(result.scored)} dinilai, ` +
              `${nf.format(result.failed)} gagal, ${nf.format(result.remaining)} sisa`)
  // Every batch failing means the money bought nothing; say so to the shell.
  if (result.scored === 0 && result.failed > 0) process.exitCode = 1
}

main().catch((err) => {
  console.error(`Gagal: ${err instanceof Error ? err.message : String(err)}`)
  process.exitCode = 1
})
