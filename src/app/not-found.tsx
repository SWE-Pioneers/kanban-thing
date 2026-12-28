import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { useDocumentTitle } from '@/hooks/use-document-title'

export default function NotFound() {
  useDocumentTitle('Not found | KanbanThing')

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-canvas px-6 text-center">
      <p className="font-mono text-2xs uppercase tracking-wide text-subtle">404</p>
      <h1 className="mt-3 text-4xl font-semibold text-fg md:text-5xl">Nothing here</h1>
      <p className="mt-4 max-w-[62ch] text-md text-muted">
        This page does not exist, or the board it pointed at has been deleted or expired.
      </p>
      <Button asChild variant="primary" size="lg" className="mt-8">
        <Link to="/">Back to home</Link>
      </Button>
    </main>
  )
}
