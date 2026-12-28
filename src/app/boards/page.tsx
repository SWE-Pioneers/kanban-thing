import { Link } from 'react-router-dom'
import { Button } from '@/components/ui'
import { AccountMenu } from '@/components/account-menu'
import { BoardLibrary } from '@/components/board-library'
import { useDocumentTitle } from '@/hooks/use-document-title'

export default function BoardsPage() {
  useDocumentTitle(
    'Your boards | KanbanThing',
    'Your synced account boards and local browser board library.'
  )

  return (
    <div className="flex min-h-screen flex-col bg-canvas">
      <header className="border-b border-subtle">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-6 py-4">
          <Link to="/" className="focus-ring rounded text-sm font-semibold text-fg">
            KanbanThing
          </Link>
          <div className="flex items-center gap-2">
            <AccountMenu />
            <Button asChild variant="primary" size="sm">
              <Link to="/onboarding">Create board</Link>
            </Button>
          </div>
        </div>
      </header>
      <main className="flex-1">
        <BoardLibrary />
      </main>
    </div>
  )
}
