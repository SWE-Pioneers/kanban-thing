import { Link } from 'react-router-dom'
import { Button } from '@/components/ui'
import { AccountMenu } from '@/components/account-menu'
import { BoardLibrary } from '@/components/board-library'
import { BrandLogo } from '@/components/brand-logo'
import { LanguageToggle } from '@/components/language-toggle'
import { useI18n } from '@/contexts/locale-context'
import { useDocumentTitle } from '@/hooks/use-document-title'

export default function BoardsPage() {
  const { messages } = useI18n()

  useDocumentTitle(
    `${messages.library.title} | ${messages.common.brand}`,
    messages.library.subtitle
  )

  return (
    <div className="flex min-h-screen min-w-0 flex-col overflow-x-hidden bg-canvas">
      <header className="border-b border-subtle">
        <div className="mx-auto flex w-full min-w-0 max-w-5xl flex-wrap items-center justify-between gap-2 px-3 py-3 sm:flex-nowrap sm:gap-3 sm:px-6 sm:py-4">
          <Link to="/" className="focus-ring shrink-0 rounded text-sm font-semibold text-fg">
            <BrandLogo />
          </Link>
          <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5 sm:flex-nowrap sm:gap-2">
            <LanguageToggle />
            <AccountMenu />
            <Button asChild variant="primary" size="sm" className="px-2.5 sm:px-2.5">
              <Link to="/onboarding">{messages.home.createBoard}</Link>
            </Button>
          </div>
        </div>
      </header>
      <main className="min-w-0 flex-1">
        <BoardLibrary />
      </main>
    </div>
  )
}
