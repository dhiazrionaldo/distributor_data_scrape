import { describe, it, expect, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// The server actions pull in the database; the cell under test never calls them.
vi.mock('@/app/manage/actions', () => ({ setTag: vi.fn(), searchCustomers: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import {
  TagStatus, TagReason, REASON_COPY, PICKER_COPY, confirmableCustomer, type PlaceTag,
} from './TagControl'

/** A match row as the page hands it over; `reason` and `decidedAt` default to
 *  the machine case, which is what most rows are. */
const tagOf = (over: Partial<PlaceTag>): PlaceTag => ({
  status: 'auto', state: 'customer-auto', customerId: 7, customerName: 'PT Kaca',
  reason: null, decidedAt: null, ...over,
})

const html = (tag: PlaceTag | null) =>
  renderToStaticMarkup(createElement(TagStatus, { placeId: 'P1', placeName: 'Toko Kaca', tag }))

const reasonHtml = (tag: PlaceTag | null) =>
  renderToStaticMarkup(createElement(TagReason, { tag }))


describe('TagStatus', () => {
  it('shows a live confirmed match as Customer MGF', () => {
    const out = html(tagOf({ status: 'confirmed', state: 'customer-confirmed' }))
    expect(out).toContain('Customer MGF')
    expect(out).toContain('var(--marker-customer)')
  })

  // The page derives `state` with markerStateOf; a confirmed match whose
  // customer was deleted arrives here as `prospect-none` with status still
  // `confirmed`. The cards and the map call it a prospect, so this must too.
  it('does not render a confirmed match to a deleted customer as a customer', () => {
    const out = html(tagOf({
      status: 'confirmed', state: 'prospect-none', customerId: 99, customerName: null,
    }))
    expect(out).not.toContain('Customer MGF')
    expect(out).not.toContain('var(--marker-customer)')
    expect(out).toContain('Belum dikonfirmasi')
  })

  it('shows a rejection as Bukan Customer, even though its customer is gone', () => {
    const out = html(tagOf({
      status: 'rejected', state: 'prospect-rejected', customerId: null, customerName: null,
    }))
    expect(out).toContain('Bukan Customer')
  })

  it('asks about a live suggestion', () => {
    const out = html(tagOf({}))
    expect(out).toContain('Perlu konfirmasi')
  })
})

describe('TagReason', () => {
  it('prints an em dash when there is no decision at all', () => {
    expect(reasonHtml(null)).toContain('–')
  })

  it('prints the reason the operator typed', () => {
    const out = reasonHtml(tagOf({
      status: 'rejected', state: 'prospect-rejected',
      reason: 'Sudah tutup sejak 2025', decidedAt: '2026-10-28T01:02:07.311Z',
    }))
    expect(out).toContain('Sudah tutup sejak 2025')
    expect(out).toContain('2026')
  })

  // The payoff of keeping customer_id on a rejection: the row can say which
  // customer the operator ruled this place out against.
  it('names the customer a rejection was decided against', () => {
    const out = reasonHtml(tagOf({
      status: 'rejected', state: 'prospect-rejected', reason: 'Nama mirip, beda usaha',
      decidedAt: '2026-10-28T01:02:07.311Z',
    }))
    expect(out).toContain('bukan PT Kaca')
  })

  // A suggestion is explained by its score and its distance, not by a sentence
  // nobody wrote. Naming the suggested customer here would read as a decision.
  it('does not name the customer of a mere suggestion', () => {
    expect(reasonHtml(tagOf({}))).not.toContain('PT Kaca')
  })

  it('still shows the date when a decision predates the reason column', () => {
    const out = reasonHtml(tagOf({
      status: 'confirmed', state: 'customer-confirmed',
      reason: null, decidedAt: '2026-10-08T01:02:07.311Z',
    }))
    expect(out).toContain('2026')
    expect(out).not.toContain('–')
  })

  // new Date(null) is the epoch; a row with no timestamp must not print 1970.
  it('prints no date for a decision with no timestamp', () => {
    expect(reasonHtml(tagOf({ reason: 'x' }))).not.toContain('1970')
  })
})

describe('confirmableCustomer', () => {
  // The point of the rule: a row the matcher has already paired with a
  // customer must not send the operator back to a search box to find that
  // same customer by hand.
  it.each([
    ['an auto link', 'customer-auto'],
    ['a review link', 'customer-review'],
  ] as const)('hands back the customer %s already names', (_label, state) => {
    expect(confirmableCustomer(tagOf({ state }))).toEqual({ id: 7, name: 'PT Kaca' })
  })

  it('has nothing to offer for a row with no match at all', () => {
    expect(confirmableCustomer(null)).toBeNull()
    expect(confirmableCustomer(tagOf({
      status: 'auto', state: 'prospect-none', customerId: null, customerName: null,
    }))).toBeNull()
  })

  // "Ganti Customer…" is a choice by definition, so it goes to the picker.
  it('does not pre-fill a confirmed row, whose action is to change the customer', () => {
    expect(confirmableCustomer(tagOf({
      status: 'confirmed', state: 'customer-confirmed',
    }))).toBeNull()
  })

  // A rejection's customer is the one this place was ruled out against — the
  // last one to put in front of someone confirming a customer.
  it('does not pre-fill a rejection with the customer it was decided against', () => {
    expect(confirmableCustomer(tagOf({
      status: 'rejected', state: 'prospect-rejected',
    }))).toBeNull()
  })

  it('falls back to the picker when the suggested customer has been deleted', () => {
    expect(confirmableCustomer(tagOf({
      state: 'customer-auto', customerId: 99, customerName: null,
    }))).toBeNull()
  })

  // The row menu stopped offering "Tandai Customer MGF…" precisely because
  // these rows carry a Konfirmasi button one column over. The menu is a portal
  // this renderer cannot see, so what is pinned here is the other half: the
  // button appears for exactly the rows confirmableCustomer answers for, and
  // the menu's omission can be read off that. The aria-label is the handle —
  // "Perlu konfirmasi" is a caption, not a button.
  it.each([
    ['a fresh suggestion', tagOf({})],
    ['a suggestion sent to review', tagOf({ state: 'customer-review' })],
    ['a confirmed row', tagOf({ status: 'confirmed', state: 'customer-confirmed' })],
    ['a rejection', tagOf({ status: 'rejected', state: 'prospect-rejected' })],
    ['a row with nothing to confirm', tagOf({
      state: 'prospect-none', customerId: null, customerName: null,
    })],
    ['no match at all', null],
  ] as [string, PlaceTag | null][])(
    'agrees with the Status cell button on %s',
    (_label, tag) => {
      expect(html(tag).includes('aria-label="Benar,'))
        .toBe(confirmableCustomer(tag) !== null)
    },
  )
})

// The dialog itself renders into a portal, which renderToStaticMarkup cannot
// see, and its save button is gated by `validateReason` — the server's own
// rule, tested in lib/zonasi/manage/tagging.test.ts. What is left to check
// here is the wording the operator reads.
describe('REASON_COPY', () => {
  it('says plainly which reason is optional and which is not', () => {
    expect(REASON_COPY.customer.label).toContain('opsional')
    expect(REASON_COPY.prospek.label).not.toContain('opsional')
  })

  it('words both titles the way the Status cell and the cards do', () => {
    expect(REASON_COPY.customer.title).toContain('Customer MGF')
    expect(REASON_COPY.prospek.title).toContain('bukan Customer')
  })
})

// The reported confusion: the picker's own title said "Pilih Customer", which
// reads as "choose what this becomes" when what it does is point the place at
// a customer that already exists. Registering a new one lives in the row
// menu's first item instead.
describe('PICKER_COPY', () => {
  it('says the picker links to a customer that already exists', () => {
    expect(PICKER_COPY.title).toBe('Hubungkan ke Customer yang ada')
    expect(PICKER_COPY.note).toContain('tidak membuat Customer baru')
  })

  it('points at where a new customer is made instead', () => {
    expect(PICKER_COPY.note).toContain('Daftarkan jadi Customer MGF')
  })
})

describe('REASON_COPY.customer', () => {
  // A confirmation now writes to the customers table as well, so the dialog
  // says so before it is confirmed.
  it('says what confirming does to the customer row', () => {
    expect(REASON_COPY.customer.note).toContain('titik lokasi')
  })
})
