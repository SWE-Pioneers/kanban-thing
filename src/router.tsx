import { lazy, Suspense } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { AuthGate } from '@/components/auth-gate'
import { PwaInstallBanner } from '@/components/pwa-install-banner'
import { PwaUpdateBanner } from '@/components/pwa-update-banner'
import { Spinner } from '@/components/ui'
import { AuthProvider } from '@/contexts/auth-context'

const Home = lazy(() => import('@/app/page'))
const BoardPage = lazy(() => import('@/app/(main)/board/page'))
const BoardsPage = lazy(() => import('@/app/boards/page'))
const OnboardingPage = lazy(() => import('@/app/onboarding/page'))
const AboutPage = lazy(() => import('@/app/about/page'))
const AgentsPage = lazy(() => import('@/app/agents/page'))
const CliPage = lazy(() => import('@/app/cli/page'))
const GuidesPage = lazy(() => import('@/app/guides/page'))
const KanbanColumnsGuide = lazy(() => import('@/app/guides/kanban-columns/page'))
const PersonalKanbanGuide = lazy(() => import('@/app/guides/personal-kanban/page'))
const ReadOnlyBoardLinksGuide = lazy(() => import('@/app/guides/read-only-board-links/page'))
const RetrospectiveBoardGuide = lazy(() => import('@/app/guides/retrospective-board/page'))
const PrivacyPage = lazy(() => import('@/app/privacy/page'))
const TermsPage = lazy(() => import('@/app/terms/page'))
const NotFound = lazy(() => import('@/app/not-found'))

function RouteFallback() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas">
      <Spinner size="lg" />
    </div>
  )
}

export function AppRouter() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Suspense fallback={<RouteFallback />}>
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
        </Suspense>
        <PwaInstallBanner />
        <PwaUpdateBanner />
      </AuthProvider>
    </BrowserRouter>
  )
}
