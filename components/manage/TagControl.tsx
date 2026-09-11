'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Command, CommandDialog, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem,
} from '@/components/ui/command'
import { setTag, searchCustomers } from '@/app/manage/actions'
import type { Tag } from '@/lib/zonasi/manage/tagging'

interface CustomerHit {
  id: number
  code: string
  name: string
}

// "Prospek" writes status: 'rejected', which runScrape.ts never re-proposes.
// On the map, rejected and untagged look identical, so without this tooltip
// the permanence of the choice would be invisible.
const PROSPEK_TITLE =
  'Ditandai permanen sebagai bukan pelanggan. Pemindaian berikutnya tidak akan mengusulkannya lagi.'

export function TagControl({ placeId, tag }: { placeId: string; tag: Tag }) {
  const [pickerOpen, setPickerOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<CustomerHit[]>([])

  const pelangganForm = useRef<HTMLFormElement>(null)
  const customerIdInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!pickerOpen) return
    const id = setTimeout(() => {
      void searchCustomers(query).then(setHits)
    }, 200)
    return () => clearTimeout(id)
  }, [query, pickerOpen])

  // Reset on the way in rather than the way out, so opening the picker never
  // flashes the previous search's results before the debounce refires.
  function openPicker() {
    setQuery('')
    setHits([])
    setPickerOpen(true)
  }

  function pickCustomer(c: CustomerHit) {
    if (customerIdInput.current) customerIdInput.current.value = String(c.id)
    setPickerOpen(false)
    pelangganForm.current?.requestSubmit()
  }

  return (
    <div className="flex items-center gap-1">
      <Button
        type="button"
        size="sm"
        variant={tag === 'pelanggan' ? 'default' : 'outline'}
        onClick={openPicker}
      >
        Pelanggan
      </Button>
      {/* Hidden form: submitted programmatically once a customer is picked
          from the combobox below, so customerId is always set before post. */}
      <form ref={pelangganForm} action={setTag} className="hidden">
        <input type="hidden" name="placeId" value={placeId} />
        <input type="hidden" name="tag" value="pelanggan" />
        <input ref={customerIdInput} type="hidden" name="customerId" />
      </form>

      <form action={setTag}>
        <input type="hidden" name="placeId" value={placeId} />
        <input type="hidden" name="tag" value="prospek" />
        <Button
          type="submit"
          size="sm"
          variant={tag === 'prospek' ? 'default' : 'outline'}
          title={PROSPEK_TITLE}
        >
          Prospek
        </Button>
      </form>

      <form action={setTag}>
        <input type="hidden" name="placeId" value={placeId} />
        <input type="hidden" name="tag" value="belum" />
        <Button
          type="submit"
          size="sm"
          variant={tag === 'belum' ? 'default' : 'outline'}
        >
          Belum ditandai
        </Button>
      </form>

      <CommandDialog
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        title="Pilih pelanggan"
        description="Cari pelanggan untuk ditautkan ke prospek ini."
      >
        <Command shouldFilter={false}>
          <CommandInput
            value={query}
            onValueChange={setQuery}
            placeholder="Cari nama pelanggan…"
          />
          <CommandList>
            <CommandEmpty>Tidak ada pelanggan yang cocok.</CommandEmpty>
            <CommandGroup>
              {hits.map((c) => (
                <CommandItem key={c.id} value={String(c.id)} onSelect={() => pickCustomer(c)}>
                  <span className="truncate">{c.name}</span>
                  <span className="ml-2 shrink-0 font-mono text-[11px] text-muted-foreground">
                    {c.code}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </CommandDialog>
    </div>
  )
}
