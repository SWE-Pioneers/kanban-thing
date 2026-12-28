import { Suspense } from 'react'
import { UserOnboarding } from '@/components'
import { Spinner } from '@/components/ui'
import { useDocumentTitle } from '@/hooks/use-document-title'

export default function OnboardingPage() {
  useDocumentTitle(
    'Create a board | KanbanThing',
    'Create a free kanban board in seconds. Name it, set a password, and share the link.'
  )

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-6 py-16">
      <Suspense fallback={<Spinner size="lg" />}>
        <UserOnboarding />
      </Suspense>
    </main>
  )
}
