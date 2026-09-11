import Link from 'next/link'
import { logout } from '@/app/manage/actions'
import { Button } from '@/components/ui/button'

export function ManageNav() {
  return (
    <header className="flex items-center gap-4 border-b border-border px-4">
      <h1 className="text-lg font-semibold tracking-tight">Kelola Data</h1>
      <nav className="flex items-center gap-1">
        <Link href="/manage/customers" className="rounded-md px-3 py-1.5 text-sm hover:bg-muted">
          Pelanggan
        </Link>
        <Link href="/manage/places" className="rounded-md px-3 py-1.5 text-sm hover:bg-muted">
          Prospek
        </Link>
      </nav>
      <div className="ml-auto flex items-center gap-2">
        <Link href="/" className="rounded-md px-3 py-1.5 text-sm hover:bg-muted">
          Kembali ke peta
        </Link>
        <form action={logout}>
          <Button type="submit" variant="outline" className="h-9">Keluar</Button>
        </form>
      </div>
    </header>
  )
}
