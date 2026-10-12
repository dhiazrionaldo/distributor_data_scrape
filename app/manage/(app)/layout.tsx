import { requireSession } from '@/lib/zonasi/auth/session'
import { ManageNav } from '@/components/manage/ManageNav'
import { Toaster } from '@/components/ui/sonner'

export const dynamic = 'force-dynamic'

export default async function ManageLayout({ children }: { children: React.ReactNode }) {
  // For the redirect UX only. The check that actually protects the data is the
  // requireSession() at the top of each Server Action — a layout does not
  // re-run when navigating between child routes, and an action invoked
  // directly never renders this at all.
  const session = await requireSession()

  return (
    <div className="h-dvh overflow-y-auto bg-muted/40">
      <ManageNav user={session.sub} />
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">{children}</main>
      <Toaster position="bottom-right" richColors closeButton />
    </div>
  )
}
