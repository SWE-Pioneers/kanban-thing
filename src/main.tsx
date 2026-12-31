import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './app/globals.css'
import { LocaleProvider } from './contexts/locale-context'
import { AppRouter } from './router'

// Self-heal once if an open tab tries to load a dynamic chunk from a superseded deploy
const CHUNK_RELOAD_KEY = 'wingkanban.chunk-reload-ts'
window.addEventListener('vite:preloadError', (event) => {
  try {
    const last = Number(window.sessionStorage.getItem(CHUNK_RELOAD_KEY) || '0')
    if (Date.now() - last > 15_000) {
      event.preventDefault()
      window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()))
      window.location.reload()
    }
  } catch {
    // Ignore storage errors
  }
})

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => {
      // Non-fatal SW registration failure
    })
  })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LocaleProvider>
      <AppRouter />
    </LocaleProvider>
  </StrictMode>
)
