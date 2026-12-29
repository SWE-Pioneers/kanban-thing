import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './app/globals.css'
import { LocaleProvider } from './contexts/locale-context'
import { AppRouter } from './router'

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
