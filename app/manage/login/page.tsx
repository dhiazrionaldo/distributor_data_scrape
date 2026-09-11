import { LoginForm } from './LoginForm'

export const dynamic = 'force-dynamic'

export default function LoginPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-4">
      <div className="w-full max-w-sm rounded-lg border border-border bg-card p-6">
        <h1 className="mb-1 text-xl font-semibold tracking-tight">Peta Zonasi</h1>
        <p className="mb-6 text-sm text-muted-foreground">Masuk untuk mengelola data.</p>
        <LoginForm />
      </div>
    </main>
  )
}
