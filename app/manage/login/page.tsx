import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { LoginForm } from './LoginForm'

export const dynamic = 'force-dynamic'

export default function LoginPage() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-muted/40 p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <span className="flex size-11 items-center justify-center rounded-xl bg-primary text-sm font-bold text-primary-foreground">
            MK
          </span>
          <h1 className="mt-4 font-heading text-xl font-semibold tracking-tight">Masuk</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Kelola Data Zonasi
          </p>
        </div>
        <div className="rounded-xl bg-card p-6 ring-1 ring-foreground/10">
          <LoginForm />
        </div>
        <Link
          href="/"
          className="mt-4 flex items-center justify-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden />
          Kembali ke peta
        </Link>
      </div>
    </main>
  )
}
