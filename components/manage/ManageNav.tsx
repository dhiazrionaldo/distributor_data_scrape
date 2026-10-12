'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { LogOut, Map as MapIcon, Store, Users } from 'lucide-react'
import { logout } from '@/app/manage/actions'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

const TABS = [
  { href: '/manage/customers', label: 'Customer', icon: Users },
  { href: '/manage/places', label: 'Prospect', icon: Store },
]

export function ManageNav({ user }: { user: string }) {
  const pathname = usePathname()

  return (
    <header className="sticky top-0 z-40 border-b bg-background/85 backdrop-blur supports-backdrop-filter:bg-background/70">
      <div className="mx-auto flex h-14 max-w-7xl items-center gap-3 px-4 sm:px-6">
        <Link href="/manage/customers" className="flex items-center gap-2 font-heading font-semibold tracking-tight">
          <span className="flex size-7 items-center justify-center rounded-md bg-primary text-[11px] font-bold text-primary-foreground">
            MG
          </span>
          <span className="hidden sm:inline">Data Management</span>
        </Link>

        <nav className="ml-2 flex items-center gap-1" aria-label="Menu kelola data">
          {TABS.map(({ href, label, icon: Icon }) => {
            const active = pathname.startsWith(href)
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm transition-colors',
                  active
                    ? 'bg-secondary font-medium text-foreground'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                <Icon className="size-4" aria-hidden />
                <span className="hidden md:inline">{label}</span>
              </Link>
            )
          })}
        </nav>

        <div className="ml-auto flex items-center gap-1">
          <Link
            href="/"
            className="flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <MapIcon className="size-4" aria-hidden />
            <span className="hidden sm:inline">Maps</span>
          </Link>
          <span className="mx-1 hidden h-5 w-px bg-border sm:block" aria-hidden />
          <span className="hidden text-sm text-muted-foreground lg:inline">{user}</span>
          <form action={logout}>
            <Button type="submit" variant="ghost" size="sm" className="text-muted-foreground">
              <LogOut aria-hidden />
              Keluar
            </Button>
          </form>
        </div>
      </div>
    </header>
  )
}
