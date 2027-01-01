import {
  Suspense,
  createContext,
  lazy,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import {
  authForgotPassword,
  authLogin,
  authLogout,
  authMe,
  authRegister,
  authRequestOtp,
  authResetPassword,
  authVerifyOtp,
  type ForgotPasswordResponse,
  type RequestOtpResponse,
} from '@/lib/api-client'
import { setPublicBaseUrl } from '@/lib/metadata'
import { clearClientCache, getCached, setCached } from '@/lib/client-cache'
import type { User } from '@/types'

const AUTH_SESSION_CACHE_KEY = 'auth:me'
const AUTH_SESSION_TTL_MS = 10 * 60_000

interface CachedAuthSession {
  user: User
  public_base_url: string | null
  bootstrap_required: boolean
}

function readCachedAuthSession(): CachedAuthSession | null {
  const hit = getCached<CachedAuthSession>(AUTH_SESSION_CACHE_KEY, AUTH_SESSION_TTL_MS)
  if (!hit?.fresh || !hit.data?.user) return null
  setPublicBaseUrl(hit.data.public_base_url)
  return hit.data
}

const AdminOtpModal = lazy(() =>
  import('@/components/admin-otp-modal').then((m) => ({ default: m.AdminOtpModal }))
)
const AdminSettingsModal = lazy(() =>
  import('@/components/admin-settings-modal').then((m) => ({ default: m.AdminSettingsModal }))
)
const AuthModal = lazy(() =>
  import('@/components/auth-modal').then((m) => ({ default: m.AuthModal }))
)
const ProfileSettingsModal = lazy(() =>
  import('@/components/profile-settings-modal').then((m) => ({ default: m.ProfileSettingsModal }))
)

export type AuthModalMode = 'login' | 'register' | 'forgot'

interface AuthContextValue {
  user: User | null
  bootstrapRequired: boolean
  loading: boolean
  login: (input: { identifier?: string; email?: string; password: string }) => Promise<User>
  register: (input: {
    email: string
    name: string
    phone?: string
    password: string
  }) => Promise<User>
  requestOtp: (input: {
    name: string
    email: string
    phone: string
    password: string
  }) => Promise<RequestOtpResponse>
  verifyOtp: (input: { request_id: string; code: string }) => Promise<User>
  forgotPassword: (input: { identifier: string }) => Promise<ForgotPasswordResponse>
  resetPassword: (input: {
    request_id?: string
    code?: string
    token?: string
    new_password: string
  }) => Promise<User>
  logout: () => Promise<void>
  refreshUser: () => Promise<User | null>
  authModalOpen: boolean
  authModalMode: AuthModalMode
  openAuthModal: (mode?: AuthModalMode) => void
  closeAuthModal: () => void
  adminOtpModalOpen: boolean
  openAdminOtpModal: () => void
  closeAdminOtpModal: () => void
  adminSettingsModalOpen: boolean
  openAdminSettingsModal: () => void
  closeAdminSettingsModal: () => void
  profileSettingsModalOpen: boolean
  openProfileSettingsModal: () => void
  closeProfileSettingsModal: () => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [initialAuth] = useState<CachedAuthSession | null>(() => readCachedAuthSession())
  const [user, setUser] = useState<User | null>(() => initialAuth?.user ?? null)
  const [bootstrapRequired, setBootstrapRequired] = useState(
    () => initialAuth?.bootstrap_required ?? false
  )
  const [loading, setLoading] = useState(() => initialAuth === null)
  const [authModalOpen, setAuthModalOpen] = useState(false)
  const [authModalMode, setAuthModalMode] = useState<AuthModalMode>('login')
  const [adminOtpModalOpen, setAdminOtpModalOpen] = useState(false)
  const [adminSettingsModalOpen, setAdminSettingsModalOpen] = useState(false)
  const [profileSettingsModalOpen, setProfileSettingsModalOpen] = useState(false)

  const refreshUser = useCallback(async () => {
    try {
      const result = await authMe()
      setPublicBaseUrl(result.public_base_url)
      if (result.user) {
        setCached<CachedAuthSession>(AUTH_SESSION_CACHE_KEY, {
          user: result.user,
          public_base_url: result.public_base_url ?? null,
          bootstrap_required: result.bootstrap_required,
        })
      } else {
        // Session expired or signed out on server: wipe all private cached data immediately
        clearClientCache()
      }
      setUser(result.user)
      setBootstrapRequired(result.bootstrap_required)
      return result.user
    } catch {
      clearClientCache()
      setUser(null)
      setBootstrapRequired(false)
      return null
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refreshUser()
  }, [refreshUser])

  const login = useCallback(
    async (input: { identifier?: string; email?: string; password: string }) => {
      const result = await authLogin(input)
      setCached<CachedAuthSession>(AUTH_SESSION_CACHE_KEY, {
        user: result.user,
        public_base_url: null,
        bootstrap_required: false,
      })
      setUser(result.user)
      setBootstrapRequired(false)
      return result.user
    },
    []
  )

  const register = useCallback(
    async (input: { email: string; name: string; phone?: string; password: string }) => {
      const result = await authRegister(input)
      setCached<CachedAuthSession>(AUTH_SESSION_CACHE_KEY, {
        user: result.user,
        public_base_url: null,
        bootstrap_required: false,
      })
      setUser(result.user)
      setBootstrapRequired(false)
      return result.user
    },
    []
  )

  const requestOtp = useCallback(
    async (input: { name: string; email: string; phone: string; password: string }) => {
      const result = await authRequestOtp(input)
      if (result.status === 'bootstrapped') {
        setCached<CachedAuthSession>(AUTH_SESSION_CACHE_KEY, {
          user: result.user,
          public_base_url: null,
          bootstrap_required: false,
        })
        setUser(result.user)
        setBootstrapRequired(false)
      }
      return result
    },
    []
  )

  const verifyOtp = useCallback(async (input: { request_id: string; code: string }) => {
    const result = await authVerifyOtp(input)
    setCached<CachedAuthSession>(AUTH_SESSION_CACHE_KEY, {
      user: result.user,
      public_base_url: null,
      bootstrap_required: false,
    })
    setUser(result.user)
    setBootstrapRequired(false)
    return result.user
  }, [])

  const forgotPassword = useCallback(async (input: { identifier: string }) => {
    return authForgotPassword(input)
  }, [])

  const resetPassword = useCallback(
    async (input: {
      request_id?: string
      code?: string
      token?: string
      new_password: string
    }) => {
      const result = await authResetPassword(input)
      setCached<CachedAuthSession>(AUTH_SESSION_CACHE_KEY, {
        user: result.user,
        public_base_url: null,
        bootstrap_required: false,
      })
      setUser(result.user)
      setBootstrapRequired(false)
      return result.user
    },
    []
  )

  const logout = useCallback(async () => {
    await authLogout()
    clearClientCache()
    setUser(null)
    setAdminOtpModalOpen(false)
    setAdminSettingsModalOpen(false)
    setProfileSettingsModalOpen(false)
  }, [])

  const openAuthModal = useCallback((mode: AuthModalMode = 'login') => {
    setAuthModalMode(mode)
    setAuthModalOpen(true)
  }, [])

  const closeAuthModal = useCallback(() => {
    setAuthModalOpen(false)
  }, [])

  const openAdminOtpModal = useCallback(() => {
    setAdminOtpModalOpen(true)
  }, [])

  const closeAdminOtpModal = useCallback(() => {
    setAdminOtpModalOpen(false)
  }, [])

  const openAdminSettingsModal = useCallback(() => {
    setAdminSettingsModalOpen(true)
  }, [])

  const closeAdminSettingsModal = useCallback(() => {
    setAdminSettingsModalOpen(false)
  }, [])

  const openProfileSettingsModal = useCallback(() => {
    setProfileSettingsModalOpen(true)
  }, [])

  const closeProfileSettingsModal = useCallback(() => {
    setProfileSettingsModalOpen(false)
  }, [])

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      bootstrapRequired,
      loading,
      login,
      register,
      requestOtp,
      verifyOtp,
      forgotPassword,
      resetPassword,
      logout,
      refreshUser,
      authModalOpen,
      authModalMode,
      openAuthModal,
      closeAuthModal,
      adminOtpModalOpen,
      openAdminOtpModal,
      closeAdminOtpModal,
      adminSettingsModalOpen,
      openAdminSettingsModal,
      closeAdminSettingsModal,
      profileSettingsModalOpen,
      openProfileSettingsModal,
      closeProfileSettingsModal,
    }),
    [
      user,
      bootstrapRequired,
      loading,
      login,
      register,
      requestOtp,
      verifyOtp,
      forgotPassword,
      resetPassword,
      logout,
      refreshUser,
      authModalOpen,
      authModalMode,
      openAuthModal,
      closeAuthModal,
      adminOtpModalOpen,
      openAdminOtpModal,
      closeAdminOtpModal,
      adminSettingsModalOpen,
      openAdminSettingsModal,
      closeAdminSettingsModal,
      profileSettingsModalOpen,
      openProfileSettingsModal,
      closeProfileSettingsModal,
    ]
  )

  return (
    <AuthContext.Provider value={value}>
      {children}
      <Suspense fallback={null}>
        {authModalOpen && (
          <AuthModal
            open={authModalOpen}
            mode={authModalMode}
            onModeChange={setAuthModalMode}
            onClose={closeAuthModal}
          />
        )}
        {user && profileSettingsModalOpen && (
          <ProfileSettingsModal
            open={profileSettingsModalOpen}
            onClose={closeProfileSettingsModal}
          />
        )}
        {user?.role === 'admin' && adminOtpModalOpen && (
          <AdminOtpModal open={adminOtpModalOpen} onClose={closeAdminOtpModal} />
        )}
        {user?.role === 'admin' && adminSettingsModalOpen && (
          <AdminSettingsModal open={adminSettingsModalOpen} onClose={closeAdminSettingsModal} />
        )}
      </Suspense>
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) {
    return {
      user: null,
      bootstrapRequired: false,
      loading: false,
      login: async () => {
        throw new Error('AuthProvider is not mounted')
      },
      register: async () => {
        throw new Error('AuthProvider is not mounted')
      },
      requestOtp: async () => {
        throw new Error('AuthProvider is not mounted')
      },
      verifyOtp: async () => {
        throw new Error('AuthProvider is not mounted')
      },
      forgotPassword: async () => {
        throw new Error('AuthProvider is not mounted')
      },
      resetPassword: async () => {
        throw new Error('AuthProvider is not mounted')
      },
      logout: async () => {},
      refreshUser: async () => null,
      authModalOpen: false,
      authModalMode: 'login',
      openAuthModal: () => {},
      closeAuthModal: () => {},
      adminOtpModalOpen: false,
      openAdminOtpModal: () => {},
      closeAdminOtpModal: () => {},
      adminSettingsModalOpen: false,
      openAdminSettingsModal: () => {},
      closeAdminSettingsModal: () => {},
      profileSettingsModalOpen: false,
      openProfileSettingsModal: () => {},
      closeProfileSettingsModal: () => {},
    }
  }
  return ctx
}
