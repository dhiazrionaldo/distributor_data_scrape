import { requireSession } from '@/lib/zonasi/auth/session'
import { ManageNav } from '@/components/manage/ManageNav'

export const dynamic = 'force-dynamic'

export default async function ManageLayout({ children }: { children: React.ReactNode }) {
  // For the redirect UX only. The check that actually protects the data is the
  // requireSession() at the top of each Server Action — a layout does not
  // re-run when navigating between child routes, and an action invoked
  // directly never renders this at all.
  await requireSession()

  return (
    <div className="grid h-dvh grid-rows-[56px_minmax(0,1fr)] overflow-hidden">
      <ManageNav />
      <main className="min-h-0 overflow-y-auto p-6">{children}</main>
    </div>
  )
}
