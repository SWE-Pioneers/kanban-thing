import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { formatDistanceToNow } from 'date-fns'
import { saveAs } from 'file-saver'
import {
  AlertTriangle,
  Cloud,
  Download,
  Globe,
  HardDrive,
  ImagePlus,
  Infinity as InfinityIcon,
  Link2,
  Lock,
  LogIn,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { Badge, Button, IconButton, Input, Modal, ModalFooter, Skeleton } from '@/components/ui'
import { useAuth } from '@/contexts/auth-context'
import { useI18n } from '@/contexts/locale-context'
import { claimBoard, createClient, fetchMyBoards, updateBoardInfo } from '@/lib/api-client'
import { boardPassword } from '@/lib/board-writes'
import { dedupeFetch, getCached, invalidateCache, setCached } from '@/lib/client-cache'
import { compressBoardImageFile } from '@/lib/image-compress'
import { formatTemplate, getMessages } from '@/lib/i18n'
import {
  forgetBoards,
  isCurrentLibraryRefresh,
  parseEntries,
  readLibrary,
  restoreBoards,
  writeLibrary,
  type ForgottenBoard,
  type Library,
  type LibraryEntry,
  type PreviewColumn,
} from '@/lib/board-library'
import type { BoardVisibility, MyBoardSummary } from '@/types'

type BoardSummary = {
  status: 'ok' | 'wrong_password' | 'not_found' | 'forbidden' | 'unreachable'
  name?: string
  expires_at?: string | null
}

const LIBRARY_CACHE_TTL_MS = 30_000

/** One `board_summary` per board: it reads no cards, so listing a library stays cheap. */
const fetchBoardSummaries = async (ids: string[]) => {
  const client = createClient()

  const summaries = await Promise.all(
    ids.map(async (id): Promise<[string, BoardSummary]> => {
      const cacheKey = `board-summary:${id}`
      const cached = getCached<BoardSummary>(cacheKey, LIBRARY_CACHE_TTL_MS)
      if (cached && cached.fresh) {
        return [id, cached.data]
      }

      const { data, error } = await client.rpc('board_summary', {
        board_id_param: id,
        password_attempt: boardPassword(id),
      })
      if (error) {
        return [id, cached ? cached.data : { status: 'unreachable' }]
      }
      const summary = data as BoardSummary
      setCached(cacheKey, summary)
      return [id, summary]
    })
  )

  return new Map(summaries)
}

export const timeLeft = (expiresAt: string | null) => {
  const messages = getMessages()
  if (expiresAt === null) return { label: messages.common.permanent, urgent: false }

  const remaining = new Date(expiresAt).getTime() - Date.now()
  if (remaining <= 0) return { label: messages.lifespan.expired, urgent: true }

  const days = Math.floor(remaining / 86400000)
  if (days > 0) return { label: formatTemplate(messages.lifespan.daysLeft, { days }), urgent: days <= 7 }

  const hours = Math.floor(remaining / 3600000)
  if (hours > 0) return { label: formatTemplate(messages.lifespan.hoursLeft, { hours }), urgent: true }
  return {
    label: formatTemplate(messages.lifespan.minutesLeft, {
      minutes: Math.max(1, Math.floor(remaining / 60000)),
    }),
    urgent: true,
  }
}

const plural = (count: number, singular: string) =>
  `${count} ${singular}${count === 1 ? '' : 's'}`

function VisibilityBadge({ visibility }: { visibility: BoardVisibility }) {
  const { messages } = useI18n()
  const Icon = visibility === 'private' ? Lock : visibility === 'public' ? Globe : Link2
  const label =
    visibility === 'private'
      ? messages.access.visPrivate
      : visibility === 'public'
        ? messages.access.visPublic
        : messages.access.visLink
  return (
    <Badge variant={visibility === 'private' ? 'accent' : 'neutral'} className="shrink-0">
      <Icon aria-hidden className="size-3" />
      {label}
    </Badge>
  )
}

function BoardThumbnail({
  preview,
  coverImage,
  boardName,
}: {
  preview: PreviewColumn[]
  coverImage?: string | null
  boardName?: string
}) {
  const { locale } = useI18n()
  const isAr = locale === 'ar'

  if (coverImage) {
    return (
      <div className="relative flex h-28 w-full min-w-0 max-w-full items-center justify-center overflow-hidden rounded-card border border-subtle bg-canvas p-2">
        <img
          src={coverImage}
          alt={boardName ? `${boardName} logo` : 'Board cover'}
          loading="lazy"
          className="max-h-full max-w-full rounded-tag object-contain"
        />
      </div>
    )
  }

  if (preview.length === 0) {
    return (
      <div className="flex h-28 w-full min-w-0 max-w-full items-center justify-center overflow-hidden rounded-card border border-dashed border-strong bg-canvas">
        <span className="text-2xs text-subtle">
          {isAr ? 'لا توجد معاينة بعد' : 'No preview yet'}
        </span>
      </div>
    )
  }

  return (
    <div className="flex h-28 w-full min-w-0 max-w-full gap-1 overflow-hidden rounded-card border border-subtle bg-canvas p-1.5">
      {preview.map((column, columnIndex) => (
        <div
          key={columnIndex}
          aria-label={
            isAr
              ? `العمود ${columnIndex + 1}، ${column.cardCount} بطاقات`
              : `Column ${columnIndex + 1}, ${column.cardCount} cards`
          }
          className="flex min-w-0 flex-1 flex-col gap-1 overflow-hidden rounded-tag bg-surface p-1"
        >
          <p className="truncate text-2xs uppercase tracking-wide text-subtle">
            {isAr ? `العمود ${columnIndex + 1}` : `Column ${columnIndex + 1}`}
          </p>
          {Array.from({ length: column.cardCount }, (_, cardIndex) => (
            <span
              key={cardIndex}
              className="h-2 shrink-0 rounded-tag border border-subtle bg-surface-raised"
            />
          ))}
        </div>
      ))}
    </div>
  )
}

function AccountBoardCard({
  board,
  canEditCover,
  onEditCover,
}: {
  board: MyBoardSummary
  canEditCover: boolean
  onEditCover: (board: MyBoardSummary) => void
}) {
  const { messages, format } = useI18n()
  const { label, urgent } = timeLeft(board.expires_at)
  const to = `/board?id=${board.id}`
  const roleLabel =
    board.role === 'owner'
      ? messages.access.roleOwner
      : board.role === 'editor'
        ? messages.access.roleEditor
        : messages.access.roleViewer

  return (
    <li className="group min-w-0 w-full max-w-full overflow-hidden rounded-panel border border-subtle bg-surface-raised p-3 transition-colors duration-fast ease-out hover:border-strong">
      <div className="relative min-w-0 overflow-hidden">
        <Link to={to} aria-hidden tabIndex={-1} className="block min-w-0 overflow-hidden rounded-card">
          <BoardThumbnail
            preview={board.preview}
            coverImage={board.cover_image}
            boardName={board.name}
          />
        </Link>
        {canEditCover && (
          <IconButton
            label={`${messages.library.editCover}: ${board.name}`}
            size="sm"
            icon={<ImagePlus />}
            onClick={() => onEditCover(board)}
            className="absolute end-1.5 top-1.5 border border-subtle bg-surface-raised/90 opacity-100 shadow-sm transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
          />
        )}
      </div>

      <div className="mt-3 flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <Link to={to} className="focus-ring block truncate rounded text-sm font-medium text-fg">
            {board.name}
          </Link>
          <p className="mt-0.5 text-2xs text-subtle">
            {format(messages.library.columnsCount, { count: board.column_count })} &middot;{' '}
            {format(messages.library.cardsCount, { count: board.card_count })}
          </p>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <VisibilityBadge visibility={board.visibility} />
        <Badge variant="neutral">{roleLabel}</Badge>
        <Badge variant={urgent ? 'danger' : 'neutral'} className="ms-auto">
          {board.expires_at === null ? (
            <InfinityIcon aria-hidden className="size-3" />
          ) : urgent ? (
            <AlertTriangle aria-hidden className="size-3" />
          ) : null}
          <span className="tabular-nums ltr:font-mono">{label}</span>
        </Badge>
      </div>
    </li>
  )
}

function BoardCard({
  entry,
  isGone,
  canClaim,
  claiming,
  onClaim,
  onForget,
}: {
  entry: LibraryEntry
  isGone: boolean
  canClaim: boolean
  claiming: boolean
  onClaim: () => void
  onForget: () => void
}) {
  const { locale, messages, dateLocale } = useI18n()
  const isAr = locale === 'ar'
  const { label, urgent } = timeLeft(entry.expiresAt)
  const to = `/board?id=${entry.id}`
  const openedRelative = formatDistanceToNow(new Date(entry.openedAt), {
    addSuffix: true,
    locale: dateLocale,
  })

  return (
    <li className="min-w-0 w-full max-w-full overflow-hidden rounded-panel border border-subtle bg-surface-raised p-3 transition-colors duration-fast ease-out hover:border-strong">
      {isGone ? (
        <div aria-hidden className="min-w-0 overflow-hidden">
          <BoardThumbnail preview={entry.preview} />
        </div>
      ) : (
        <Link to={to} aria-hidden tabIndex={-1} className="block min-w-0 overflow-hidden rounded-card">
          <BoardThumbnail preview={entry.preview} />
        </Link>
      )}

      <div className="mt-3 flex min-w-0 items-start gap-2">
        <div className="min-w-0 flex-1">
          {isGone ? (
            <p className="truncate text-sm font-medium text-muted">{entry.name}</p>
          ) : (
            <Link to={to} className="focus-ring block truncate rounded text-sm font-medium text-fg">
              {entry.name}
            </Link>
          )}
          <p className="mt-0.5 truncate text-2xs text-subtle">
            {isAr ? `فُتحت ${openedRelative}` : `Opened ${openedRelative}`}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {isGone ? (
            <Badge variant="danger" className="shrink-0">
              <AlertTriangle aria-hidden className="size-3" />
              {messages.library.gone}
            </Badge>
          ) : (
            <Badge variant={urgent ? 'danger' : 'neutral'} className="shrink-0">
              {entry.expiresAt === null ? (
                <InfinityIcon aria-hidden className="size-3" />
              ) : urgent ? (
                <AlertTriangle aria-hidden className="size-3" />
              ) : null}
              <span className="tabular-nums ltr:font-mono">{label}</span>
            </Badge>
          )}

          <IconButton
            label={isAr ? `إزالة ${entry.name}` : `Forget ${entry.name}`}
            variant="danger"
            size="sm"
            icon={<X />}
            onClick={onForget}
          />
        </div>
      </div>

      {canClaim && !isGone && (
        <div className="mt-2.5 flex justify-end border-t border-subtle pt-2">
          <Button size="sm" variant="ghost" onClick={onClaim} disabled={claiming}>
            <ShieldCheck />
            {claiming ? messages.access.claiming : messages.library.claimAction}
          </Button>
        </div>
      )}
    </li>
  )
}

export function BoardLibrary() {
  const { user, loading: authLoading, openAuthModal } = useAuth()
  const { locale, messages, dateLocale } = useI18n()
  const isAr = locale === 'ar'
  const accountBoardsCacheKey = user ? `my-boards:${user.id}` : null
  const [accountBoards, setAccountBoards] = useState<MyBoardSummary[]>(() =>
    accountBoardsCacheKey
      ? (getCached<MyBoardSummary[]>(accountBoardsCacheKey, LIBRARY_CACHE_TTL_MS)?.data ?? [])
      : []
  )
  const [loadingAccountBoards, setLoadingAccountBoards] = useState(false)
  const [claimingId, setClaimingId] = useState<string | null>(null)
  const [editingCoverBoard, setEditingCoverBoard] = useState<MyBoardSummary | null>(null)
  const [coverDraft, setCoverDraft] = useState('')
  const [coverError, setCoverError] = useState('')
  const [savingCover, setSavingCover] = useState(false)
  const coverFileInput = useRef<HTMLInputElement>(null)

  const [library, setLibrary] = useState<Library | null>(null)
  const [goneIds, setGoneIds] = useState<string[]>([])
  const [checkFailed, setCheckFailed] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [pendingForgetIds, setPendingForgetIds] = useState<string[] | null>(null)
  const [undoForget, setUndoForget] = useState<{
    forgotten: ForgottenBoard[]
    goneIds: string[]
  } | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const refreshGeneration = useRef(0)

  useEffect(
    () => () => {
      if (undoTimer.current) clearTimeout(undoTimer.current)
    },
    []
  )

  const loadAccountBoards = useCallback(
    async (force = false) => {
      if (!user || !accountBoardsCacheKey) {
        setAccountBoards([])
        setLoadingAccountBoards(false)
        return
      }

      const cached = force
        ? null
        : getCached<MyBoardSummary[]>(accountBoardsCacheKey, LIBRARY_CACHE_TTL_MS)

      if (cached) {
        setAccountBoards(cached.data)
        setLoadingAccountBoards(false)
        if (cached.fresh) {
          return
        }
      } else {
        setLoadingAccountBoards(true)
      }

      try {
        const boards = await dedupeFetch(
          accountBoardsCacheKey,
          async () => (await fetchMyBoards()).boards,
          { ttlMs: LIBRARY_CACHE_TTL_MS, force }
        )
        setAccountBoards(boards)
      } catch (err) {
        console.error('Failed to load account boards:', err)
      } finally {
        setLoadingAccountBoards(false)
      }
    },
    [accountBoardsCacheKey, user]
  )

  useEffect(() => {
    void loadAccountBoards()
  }, [loadAccountBoards])

  const refresh = useCallback(async (current: Library) => {
    const generation = ++refreshGeneration.current
    setLibrary(current)
    if (current.entries.length === 0) return

    const live = await fetchBoardSummaries(current.entries.map((entry) => entry.id))
    if (!isCurrentLibraryRefresh(generation, refreshGeneration.current)) return

    const statusOf = (id: string) => live.get(id)?.status

    const next = {
      ...current,
      entries: current.entries.map((entry) => {
        const summary = live.get(entry.id)
        return summary?.status === 'ok'
          ? { ...entry, name: summary.name!, expiresAt: summary.expires_at ?? null }
          : entry
      }),
    }

    writeLibrary(next)
    setLibrary(next)
    setGoneIds(
      current.entries.filter((entry) => statusOf(entry.id) === 'not_found').map((entry) => entry.id)
    )
    setCheckFailed(current.entries.some((entry) => statusOf(entry.id) === 'unreachable'))
  }, [])

  useEffect(() => {
    refresh(readLibrary())
  }, [refresh])

  const handleClaim = async (entry: LibraryEntry) => {
    setClaimingId(entry.id)
    setNotice(null)
    try {
      await claimBoard(entry.id, boardPassword(entry.id))
      if (accountBoardsCacheKey) invalidateCache(accountBoardsCacheKey)
      invalidateCache('switcher')
      await loadAccountBoards(true)
      setNotice(`Claimed "${entry.name}" to your account.`)
    } catch (err) {
      setNotice(
        err instanceof Error
          ? err.message
          : `Could not claim "${entry.name}". Open the board and unlock it first if it has a password.`
      )
    } finally {
      setClaimingId(null)
    }
  }

  const requestForget = (ids: string[]) => {
    if (ids.length > 0) setPendingForgetIds(ids)
  }

  const forget = () => {
    if (!pendingForgetIds) return

    refreshGeneration.current += 1
    const forgottenGoneIds = goneIds.filter((id) => pendingForgetIds.includes(id))
    const result = forgetBoards(pendingForgetIds)
    setLibrary(result.library)
    setGoneIds((current) => current.filter((id) => !pendingForgetIds.includes(id)))
    setPendingForgetIds(null)
    setNotice(null)

    if (undoTimer.current) clearTimeout(undoTimer.current)
    setUndoForget({ forgotten: result.forgotten, goneIds: forgottenGoneIds })
    undoTimer.current = setTimeout(() => {
      setUndoForget(null)
      undoTimer.current = null
    }, 10000)
  }

  const undo = () => {
    if (!undoForget) return

    refreshGeneration.current += 1
    if (undoTimer.current) clearTimeout(undoTimer.current)
    setLibrary(restoreBoards(undoForget.forgotten))
    setGoneIds((current) => [...new Set([...current, ...undoForget.goneIds])])
    setUndoForget(null)
    undoTimer.current = null
    setNotice('The board was restored to this browser.')
  }

  const exportList = () => {
    if (!library) return

    const exportedAt = new Date().toISOString()
    const file = { kind: 'kanbanthing-library', version: 1, exportedAt, entries: library.entries }
    const next = { ...library, exportedAt }

    writeLibrary(next)
    setLibrary(next)
    saveAs(
      new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }),
      `kanbanthing-boards-${exportedAt.replace(/[:.]/g, '-')}.json`
    )
  }

  const importList = async (file: File) => {
    let parsed: unknown
    try {
      parsed = JSON.parse(await file.text())
    } catch {
      setNotice('That file is not valid JSON.')
      return
    }

    const contents = parsed as { kind?: unknown; entries?: unknown }
    if (contents?.kind !== 'kanbanthing-library') {
      setNotice('That is not a KanbanThing library export.')
      return
    }

    const imported = parseEntries(contents.entries)
    if (imported.length === 0) {
      setNotice('That file has no boards in it.')
      return
    }

    const current = library ?? readLibrary()
    const merged = new Map(current.entries.map((entry) => [entry.id, entry]))
    let added = 0

    for (const entry of imported) {
      const existing = merged.get(entry.id)
      if (!existing) added += 1
      if (!existing || existing.openedAt < entry.openedAt) merged.set(entry.id, entry)
    }

    setNotice(
      `Added ${plural(added, 'board')}. ${plural(imported.length - added, 'board')} already here.`
    )
    await refresh({ ...current, entries: [...merged.values()] })
  }

  const entries = [...(library?.entries ?? [])].sort((a, b) => b.openedAt.localeCompare(a.openedAt))
  const accountBoardIds = new Set(accountBoards.map((board) => board.id))

  return (
    <div className="mx-auto w-full min-w-0 max-w-5xl overflow-x-hidden px-4 py-6 sm:px-6 sm:py-10">
      <h1 className="text-2xl font-semibold text-fg md:text-3xl">{messages.library.title}</h1>
      <p className="mt-3 max-w-[62ch] text-md text-muted">
        {messages.library.subtitle}
      </p>

      {!authLoading && !user && (
        <section className="mt-8 min-w-0 overflow-hidden rounded-panel border border-accent bg-surface p-4">
          <div className="flex flex-wrap items-center gap-3">
            <Cloud aria-hidden className="size-4 shrink-0 text-accent" />
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-medium text-fg">
                {isAr ? 'مزامنة اللوحات عبر الأجهزة' : 'Sync boards across devices'}
              </h2>
              <p className="mt-0.5 text-sm text-muted">
                {messages.library.signInPrompt}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="primary" onClick={() => openAuthModal('login')}>
                <LogIn />
                {messages.auth.signIn}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => openAuthModal('register')}>
                {messages.auth.createAccount}
              </Button>
            </div>
          </div>
        </section>
      )}

      {user && (
        <section aria-labelledby="account-boards-heading" className="mt-8 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Cloud aria-hidden className="size-4 shrink-0 text-accent" />
              <h2 id="account-boards-heading" className="truncate text-base font-semibold text-fg">
                {messages.library.accountBoards}
              </h2>
              <Badge variant="neutral">{accountBoards.length}</Badge>
            </div>
            <Button asChild size="sm" variant="primary">
              <Link to="/onboarding">{messages.navbar.newBoard}</Link>
            </Button>
          </div>

          {loadingAccountBoards ? (
            <ul className="mt-4 grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2].map((placeholder) => (
                <li
                  key={placeholder}
                  className="min-w-0 w-full max-w-full overflow-hidden rounded-panel border border-subtle bg-surface-raised p-3"
                >
                  <Skeleton className="h-28 w-full rounded-card" />
                  <Skeleton className="mt-3 h-4 w-32" />
                </li>
              ))}
            </ul>
          ) : accountBoards.length === 0 ? (
            <div className="mt-4 rounded-panel border border-dashed border-strong px-6 py-8 text-center">
              <p className="text-sm font-medium text-fg">{messages.library.emptyAccount}</p>
              <p className="mx-auto mt-1 max-w-[54ch] text-xs text-muted">
                {isAr
                  ? 'أنشئ لوحة جديدة أثناء تسجيل الدخول، أو اربط أي لوحة من مكتبة المتصفح أدناه.'
                  : 'Create a new board while signed in, or claim any board from your browser library below.'}
              </p>
            </div>
          ) : (
            <ul className="mt-4 grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {accountBoards.map((board) => (
                <AccountBoardCard
                  key={board.id}
                  board={board}
                  canEditCover={
                    board.role === 'owner' || board.role === 'editor' || user.role === 'admin'
                  }
                  onEditCover={(target) => {
                    setEditingCoverBoard(target)
                    setCoverDraft(target.cover_image ?? '')
                    setCoverError('')
                  }}
                />
              ))}
            </ul>
          )}
        </section>
      )}

      <section aria-labelledby="browser-library-heading" className="mt-10 min-w-0">
        <div className="flex items-center gap-2">
          <HardDrive aria-hidden className="size-4 text-muted" />
          <h2 id="browser-library-heading" className="text-base font-semibold text-fg">
            {messages.library.browserLibrary}
          </h2>
          {library && <Badge variant="neutral">{entries.length}</Badge>}
        </div>

        <div className="mt-4 rounded-panel border border-subtle bg-surface p-4">
          <div className="flex gap-3">
            <HardDrive aria-hidden className="mt-0.5 size-4 shrink-0 text-muted" />
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-medium text-fg">
                {isAr ? 'محفوظة في هذا المتصفح فقط' : 'Saved in this browser only'}
              </h3>
              <p className="mt-1.5 max-w-[62ch] text-sm text-muted">
                {isAr
                  ? 'مسح ذاكرة المتصفح المؤقتة يمسح هذه القائمة المحلية. اربط اللوحات بحسابك أو صدّر القائمة للاحتفاظ بنسخة احتياطية.'
                  : 'Clearing your browser cache or site data wipes this local list. Claim boards to your account or export this list to keep a backup.'}
              </p>
              {library && library.entries.length > 0 && (
                <p className="mt-2 text-xs text-subtle">
                  {library.exportedAt
                    ? isAr
                      ? `${library.entries.length} لوحة محفوظة. آخر تصدير ${formatDistanceToNow(new Date(library.exportedAt), { addSuffix: true, locale: dateLocale })}.`
                      : `${plural(library.entries.length, 'board')} saved. Last exported ${formatDistanceToNow(new Date(library.exportedAt), { addSuffix: true, locale: dateLocale })}.`
                    : isAr
                      ? `${library.entries.length} لوحة محفوظة، لم يتم التصدير بعد.`
                      : `${plural(library.entries.length, 'board')} saved, never exported.`}
                </p>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button size="sm" onClick={exportList} disabled={entries.length === 0}>
                  <Download />
                  {messages.library.exportLibrary}
                </Button>
                <Button size="sm" onClick={() => fileInput.current?.click()}>
                  <Upload />
                  {messages.library.importLibrary}
                </Button>
              </div>
            </div>
          </div>

          <Input
            ref={fileInput}
            type="file"
            accept="application/json"
            className="hidden"
            aria-hidden
            tabIndex={-1}
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) importList(file)
            }}
          />
        </div>

        {notice && (
          <p role="status" className="mt-4 text-sm text-muted">
            {notice}
          </p>
        )}

        {undoForget && (
          <div
            role="status"
            className="mt-4 flex flex-wrap items-center gap-3 rounded-panel border border-subtle bg-surface px-4 py-3"
          >
            <p className="min-w-0 flex-1 text-sm text-muted">
              {isAr
                ? `تمت إزالة ${undoForget.forgotten.length} لوحة من هذا المتصفح. يمكنك التراجع لفترة وجيزة.`
                : `${undoForget.forgotten.length === 1 ? 'Board removed from this browser.' : `${undoForget.forgotten.length} boards removed from this browser.`} Undo is available briefly.`}
            </p>
            <Button size="sm" onClick={undo}>
              {messages.library.undoForget}
            </Button>
          </div>
        )}

        {goneIds.length > 0 && (
          <div
            role="status"
            className="mt-4 flex flex-wrap items-center gap-3 rounded-panel border border-subtle bg-danger-soft px-4 py-3"
          >
            <AlertTriangle aria-hidden className="size-4 shrink-0 text-danger" />
            <p className="min-w-0 flex-1 text-sm text-danger">
              {isAr
                ? `${goneIds.length} لوحة لم تعد موجودة (انتهت صلاحيتها أو حُذفت).`
                : goneIds.length === 1
                  ? 'One board is gone. It expired or was deleted, and its link no longer works.'
                  : `${goneIds.length} boards are gone. They expired or were deleted, and their links no longer work.`}
            </p>
            <Button size="sm" onClick={() => requestForget(goneIds)}>
              {isAr ? `إزالة (${goneIds.length})` : `Remove ${goneIds.length === 1 ? 'it' : 'them'}`}
            </Button>
          </div>
        )}

        {checkFailed && (
          <p className="mt-4 text-xs text-subtle">
            {isAr
              ? 'تعذّر التحقق من اللوحات المتاحة حالياً.'
              : 'Could not check which boards are still alive. The times below are from your last visit.'}
          </p>
        )}

        {library === null && (
          <ul className="mt-6 grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((placeholder) => (
              <li
                key={placeholder}
                className="min-w-0 w-full max-w-full overflow-hidden rounded-panel border border-subtle bg-surface-raised p-3"
              >
                <Skeleton className="h-28 w-full rounded-card" />
                <Skeleton className="mt-3 h-4 w-32" />
              </li>
            ))}
          </ul>
        )}

        {library !== null && entries.length === 0 && (
          <div className="mt-6 rounded-panel border border-dashed border-strong px-6 py-12 text-center">
            <h3 className="text-sm font-medium text-fg">{messages.library.emptyBrowser}</h3>
            <p className="mx-auto mt-2 max-w-[54ch] text-sm text-muted">
              {isAr
                ? 'أنشئ لوحة أو افتحها وستظهر هنا تلقائياً دون الحاجة لحفظ الرابط.'
                : 'Create or open a board and it appears here, so you never have to keep the link yourself.'}
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <Button asChild size="sm">
                <Link to="/onboarding">{messages.home.createBoard}</Link>
              </Button>
              <Button size="sm" onClick={() => fileInput.current?.click()}>
                <Upload />
                {messages.library.importLibrary}
              </Button>
            </div>
          </div>
        )}

        {entries.length > 0 && (
          <ul className="mt-6 grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {entries.map((entry) => (
              <BoardCard
                key={entry.id}
                entry={entry}
                isGone={goneIds.includes(entry.id)}
                canClaim={Boolean(user) && !accountBoardIds.has(entry.id)}
                claiming={claimingId === entry.id}
                onClaim={() => void handleClaim(entry)}
                onForget={() => requestForget([entry.id])}
              />
            ))}
          </ul>
        )}
      </section>

      <Modal
        open={editingCoverBoard !== null}
        onClose={() => {
          if (!savingCover) setEditingCoverBoard(null)
        }}
        title={
          editingCoverBoard
            ? `${messages.library.coverModalTitle} — ${editingCoverBoard.name}`
            : messages.library.coverModalTitle
        }
        size="md"
      >
        <div className="space-y-3">
          {coverDraft.trim() ? (
            <div className="flex h-36 items-center justify-center overflow-hidden rounded-card border border-subtle bg-canvas p-3">
              <img
                src={coverDraft.trim()}
                alt={editingCoverBoard?.name ?? 'Board cover preview'}
                className="max-h-full max-w-full rounded-tag object-contain"
              />
            </div>
          ) : (
            <div className="flex h-28 items-center justify-center rounded-card border border-dashed border-strong bg-canvas text-xs text-subtle">
              {messages.library.coverHint}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={savingCover}
              onClick={() => coverFileInput.current?.click()}
            >
              <Upload />
              {messages.library.uploadCover}
            </Button>
            {coverDraft.trim() && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={savingCover}
                onClick={() => {
                  setCoverDraft('')
                  setCoverError('')
                }}
              >
                <Trash2 />
                {messages.library.removeCover}
              </Button>
            )}
            <Input
              ref={coverFileInput}
              type="file"
              accept="image/*"
              className="hidden"
              aria-hidden
              tabIndex={-1}
              onChange={async (event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (!file) return
                setCoverError('')
                try {
                  const dataUrl = await compressBoardImageFile(file)
                  setCoverDraft(dataUrl)
                } catch (err) {
                  setCoverError(err instanceof Error ? err.message : messages.library.coverSaveFailed)
                }
              }}
            />
          </div>

          <div>
            <Input
              dir="ltr"
              aria-label={messages.library.coverUrlPlaceholder}
              value={coverDraft.startsWith('data:image/') ? '' : coverDraft}
              onChange={(event) => {
                setCoverDraft(event.target.value)
                if (coverError) setCoverError('')
              }}
              placeholder={messages.library.coverUrlPlaceholder}
            />
            <p className="mt-1 text-2xs text-subtle">{messages.library.coverHint}</p>
            {coverError && (
              <p role="alert" className="mt-1 text-xs text-danger">
                {coverError}
              </p>
            )}
          </div>
        </div>

        <ModalFooter>
          <Button
            variant="ghost"
            disabled={savingCover}
            onClick={() => setEditingCoverBoard(null)}
          >
            {messages.common.cancel}
          </Button>
          <Button
            variant="primary"
            disabled={savingCover}
            onClick={async () => {
              if (!editingCoverBoard) return
              setSavingCover(true)
              setCoverError('')
              try {
                const nextCover = coverDraft.trim() || null
                const updated = await updateBoardInfo(
                  editingCoverBoard.id,
                  { cover_image: nextCover },
                  boardPassword(editingCoverBoard.id)
                )
                setAccountBoards((prev) => {
                  const next = prev.map((b) =>
                    b.id === editingCoverBoard.id ? { ...b, cover_image: updated.cover_image } : b
                  )
                  if (accountBoardsCacheKey) setCached(accountBoardsCacheKey, next)
                  return next
                })
                invalidateCache('switcher')
                setEditingCoverBoard(null)
              } catch (err) {
                setCoverError(err instanceof Error ? err.message : messages.library.coverSaveFailed)
              } finally {
                setSavingCover(false)
              }
            }}
          >
            {savingCover ? messages.common.saving : messages.common.save}
          </Button>
        </ModalFooter>
      </Modal>

      <Modal
        open={pendingForgetIds !== null}
        onClose={() => setPendingForgetIds(null)}
        title={
          isAr
            ? 'إزالة من المتصفح؟'
            : pendingForgetIds?.length === 1
              ? 'Forget this board?'
              : 'Forget these boards?'
        }
        size="sm"
      >
        <p className="text-sm text-muted">
          {isAr
            ? 'سيؤدي هذا إلى إزالة اللوحة من هذا المتصفح ومسح كلمة المرور المحفوظة في هذا التبويب فقط، ولن يحذف أي شيء من الخادم.'
            : `This removes the board${pendingForgetIds?.length === 1 ? '' : 's'} from this browser and clears the saved password in this tab. It does not delete anything on the server. You can undo for a few seconds; after that, recovery requires the board link and password.`}
        </p>
        <ModalFooter>
          <Button variant="ghost" onClick={() => setPendingForgetIds(null)}>
            {messages.common.cancel}
          </Button>
          <Button variant="danger" onClick={forget}>
            {isAr
              ? 'إزالة'
              : `Forget ${pendingForgetIds?.length === 1 ? 'board' : 'boards'}`}
          </Button>
        </ModalFooter>
      </Modal>
    </div>
  )
}
