import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './app/globals.css'
import { LocaleProvider } from './contexts/locale-context'
import { AppRouter } from './router'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LocaleProvider>
      <AppRouter />
    </LocaleProvider>
  </StrictMode>
)
