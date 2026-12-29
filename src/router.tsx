import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { AuthGate } from '@/components/auth-gate'
import { PwaInstallBanner } from '@/components/pwa-install-banner'
import { AuthProvider } from '@/contexts/auth-context'
import Home from '@/app/page'
import BoardPage from '@/app/(main)/board/page'
import BoardsPage from '@/app/boards/page'
import OnboardingPage from '@/app/onboarding/page'
import AboutPage from '@/app/about/page'
import AgentsPage from '@/app/agents/page'
import CliPage from '@/app/cli/page'
import GuidesPage from '@/app/guides/page'
import KanbanColumnsGuide from '@/app/guides/kanban-columns/page'
import PersonalKanbanGuide from '@/app/guides/personal-kanban/page'
import ReadOnlyBoardLinksGuide from '@/app/guides/read-only-board-links/page'
import RetrospectiveBoardGuide from '@/app/guides/retrospective-board/page'
import PrivacyPage from '@/app/privacy/page'
import TermsPage from '@/app/terms/page'
import NotFound from '@/app/not-found'

export function AppRouter() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route
            path="/"
            element={
              <AuthGate>
                <Home />
              </AuthGate>
            }
          />
          <Route
            path="/board"
            element={
              <AuthGate allowReadOnlyBoard>
                <BoardPage />
              </AuthGate>
            }
          />
          <Route
            path="/boards"
            element={
              <AuthGate>
                <BoardsPage />
              </AuthGate>
            }
          />
          <Route
            path="/onboarding"
            element={
              <AuthGate>
                <OnboardingPage />
              </AuthGate>
            }
          />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/agents" element={<AgentsPage />} />
          <Route path="/cli" element={<CliPage />} />
          <Route path="/guides" element={<GuidesPage />} />
          <Route path="/guides/kanban-columns" element={<KanbanColumnsGuide />} />
          <Route path="/guides/personal-kanban" element={<PersonalKanbanGuide />} />
          <Route path="/guides/read-only-board-links" element={<ReadOnlyBoardLinksGuide />} />
          <Route path="/guides/retrospective-board" element={<RetrospectiveBoardGuide />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/terms" element={<TermsPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
        <PwaInstallBanner />
      </AuthProvider>
    </BrowserRouter>
  )
}
