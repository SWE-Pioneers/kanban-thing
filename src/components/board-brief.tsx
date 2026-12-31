'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FolderKanban,
  Link2,
  Mail,
  Pencil,
  Phone,
  Plus,
  X,
} from 'lucide-react'
import { MarkdownContent } from '@/components/markdown-content'
import { Badge, Button, IconButton, Input, Modal, ModalFooter, Textarea } from '@/components/ui'
import { LinkCopyButton } from '@/components/link-copy-button'
import { useI18n } from '@/contexts/locale-context'
import { createClient, fetchBoardInfo, fetchSwitcherBoards, updateBoardInfo } from '@/lib/api-client'
import { boardPassword, writeMessage } from '@/lib/board-writes'
import { getCached, setCached } from '@/lib/client-cache'
import { cn } from '@/lib/utils'
import {
  formatCardLinkDisplay,
  getCardLinkKind,
  isSafeCardLinkUrl,
  normalizeCardLinkUrl,
} from '@shared/links'
import type {
  BoardBriefResult,
  BoardSwitcherItem,
  Card,
  CardLink,
  RelatedBoardRef,
  WriteResult,
} from '@/types'

const BRIEF_MAX_LENGTH = 4000
const BRIEF_CACHE_TTL_MS = 60_000

interface CachedBoardInfo {
  brief: string | null
  links: CardLink[]
  related_boards: RelatedBoardRef[]
}

const briefCacheKey = (boardId: string) => `board-info:${boardId}`

const collapsedKey = (boardId: string) => `kanbanthing.brief.collapsed.${boardId}`

function readBriefCollapsed(boardId: string): boolean {
  try {
    const saved = localStorage.getItem(collapsedKey(boardId))
    if (saved === '1') return true
    if (saved === '0') return false
    return typeof window !== 'undefined' && window.innerWidth < 640
  } catch {
    return false
  }
}

interface AggregatedLink {
  key: string
  label: string
  url: string
  source: 'board' | 'card'
  card?: Card
}

export default function BoardBrief({
  boardId,
  readOnly = false,
  cards = [],
  onOpenCard,
}: {
  boardId: string
  readOnly?: boolean
  cards?: Card[]
  onOpenCard?: (card: Card) => void
}) {
  const { messages, format } = useI18n()
  const client = useMemo(() => createClient(), [])
  const initialCachedInfo = getCached<CachedBoardInfo>(briefCacheKey(boardId), BRIEF_CACHE_TTL_MS)?.data ?? null
  const [brief, setBrief] = useState<string | null | undefined>(() =>
    initialCachedInfo ? initialCachedInfo.brief : undefined
  )
  const [boardLinks, setBoardLinks] = useState<CardLink[]>(() => initialCachedInfo?.links ?? [])
  const [relatedBoards, setRelatedBoards] = useState<RelatedBoardRef[]>(
    () => initialCachedInfo?.related_boards ?? []
  )
  const [isLoading, setIsLoading] = useState(() => initialCachedInfo === null)
  const [isCollapsed, setIsCollapsed] = useState(() => readBriefCollapsed(boardId))
  const [showAllLinks, setShowAllLinks] = useState(false)
  const [isEditorOpen, setIsEditorOpen] = useState(false)
  const [isPreview, setIsPreview] = useState(false)
  const [isSaving, setIsSaving] = useState(false)

  const [draft, setDraft] = useState('')
  const [draftLinks, setDraftLinks] = useState<CardLink[]>([])
  const [draftRelatedIds, setDraftRelatedIds] = useState<string[]>([])
  const [availableBoards, setAvailableBoards] = useState<BoardSwitcherItem[]>([])
  const [newLinkLabel, setNewLinkLabel] = useState('')
  const [newLinkUrl, setNewLinkUrl] = useState('')
  const [linkError, setLinkError] = useState('')
  const [saveError, setSaveError] = useState('')

  const briefRef = useRef<HTMLTextAreaElement>(null)
  const linkLabelRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let cancelled = false

    const cacheKey = briefCacheKey(boardId)
    const cached = getCached<CachedBoardInfo>(cacheKey, BRIEF_CACHE_TTL_MS)

    if (cached) {
      setBrief(cached.data.brief)
      setBoardLinks(cached.data.links)
      setRelatedBoards(cached.data.related_boards)
      setIsLoading(false)
    } else {
      setBrief(undefined)
      setBoardLinks([])
      setRelatedBoards([])
      setIsLoading(true)
    }
    setShowAllLinks(false)
    setIsCollapsed(readBriefCollapsed(boardId))

    const load = async () => {
      try {
        const info = await fetchBoardInfo(boardId, boardPassword(boardId))
        if (cancelled) return
        const nextInfo: CachedBoardInfo = {
          brief: info.brief ?? null,
          links: info.links ?? [],
          related_boards: info.related_boards ?? [],
        }
        setCached(cacheKey, nextInfo)
        setIsLoading(false)
        setBrief(nextInfo.brief)
        setBoardLinks(nextInfo.links)
        setRelatedBoards(nextInfo.related_boards)
        return
      } catch {
        // Fall back to legacy board_brief RPC if needed
      }
      const { data, error } = await client.rpc<BoardBriefResult>('board_brief', {
        board_id_param: boardId,
        password_attempt: boardPassword(boardId),
      })
      if (cancelled) return
      setIsLoading(false)
      if (error || data?.status !== 'ok') return
      const nextInfo: CachedBoardInfo = {
        brief: data.brief ?? null,
        links: data.links ?? [],
        related_boards: data.related_boards ?? [],
      }
      setCached(cacheKey, nextInfo)
      setBrief(nextInfo.brief)
      setBoardLinks(nextInfo.links)
      setRelatedBoards(nextInfo.related_boards)
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [boardId, client])

  useEffect(() => {
    if (saveError === messages.board.briefEmptyError && !isPreview) briefRef.current?.focus()
  }, [isPreview, saveError, messages.board.briefEmptyError])

  const aggregatedLinks = useMemo<AggregatedLink[]>(() => {
    const items: AggregatedLink[] = []
    for (const link of boardLinks) {
      if (isSafeCardLinkUrl(link.url)) {
        items.push({
          key: `board-${link.id}`,
          label: link.label,
          url: link.url,
          source: 'board',
        })
      }
    }
    for (const card of cards) {
      for (const link of card.links ?? []) {
        if (isSafeCardLinkUrl(link.url)) {
          items.push({
            key: `card-${card.id}-${link.id}`,
            label: link.label,
            url: link.url,
            source: 'card',
            card,
          })
        }
      }
    }
    return items
  }, [boardLinks, cards])

  const cardLinksOnly = useMemo(
    () => aggregatedLinks.filter((item) => item.source === 'card'),
    [aggregatedLinks]
  )

  const toggleCollapsed = () => {
    const next = !isCollapsed
    setIsCollapsed(next)
    try {
      if (next) {
        localStorage.setItem(collapsedKey(boardId), '1')
      } else if (typeof window !== 'undefined' && window.innerWidth < 640) {
        localStorage.setItem(collapsedKey(boardId), '0')
      } else {
        localStorage.removeItem(collapsedKey(boardId))
      }
    } catch {
      // Ignore storage errors in restricted browsing modes
    }
  }

  const openEditor = () => {
    setDraft(brief ?? '')
    setDraftLinks(boardLinks)
    setDraftRelatedIds(relatedBoards.map((b) => b.id))
    setNewLinkLabel('')
    setNewLinkUrl('')
    setLinkError('')
    setIsPreview(false)
    setSaveError('')
    setIsEditorOpen(true)

    if (typeof fetchSwitcherBoards === 'function') {
      void fetchSwitcherBoards()
        .then((res) => {
          setAvailableBoards((res?.boards ?? []).filter((b) => b.id !== boardId))
        })
        .catch(() => {
          // Non-fatal in anonymous/test environments
        })
    }
  }

  const handleAddDraftLink = () => {
    const normalized = normalizeCardLinkUrl(newLinkUrl)
    if (!normalized) {
      setLinkError(messages.board.linkUrlInvalid)
      return
    }
    const label = newLinkLabel.trim() || normalized.suggestedLabel || normalized.display
    setDraftLinks((current) => [
      ...current,
      { id: crypto.randomUUID(), label, url: normalized.url },
    ])
    setNewLinkLabel('')
    setNewLinkUrl('')
    setLinkError('')
  }

  const toggleRelatedBoard = (id: string) => {
    setDraftRelatedIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
    )
  }

  const save = async () => {
    const hasStructuredInfo = draftLinks.length > 0 || draftRelatedIds.length > 0
    if (!draft.trim() && !hasStructuredInfo) {
      setSaveError(messages.board.briefEmptyError)
      setIsPreview(false)
      return
    }

    setIsSaving(true)
    setSaveError('')

    try {
      if (typeof updateBoardInfo === 'function') {
        const res = await updateBoardInfo(
          boardId,
          {
            brief: draft.slice(0, BRIEF_MAX_LENGTH).trim() || null,
            links: draftLinks,
            related_board_ids: draftRelatedIds,
          },
          boardPassword(boardId)
        )
        const nextInfo: CachedBoardInfo = {
          brief: res.brief ?? null,
          links: res.links ?? [],
          related_boards: res.related_boards ?? [],
        }
        setCached(briefCacheKey(boardId), nextInfo)
        setBrief(nextInfo.brief)
        setBoardLinks(nextInfo.links)
        setRelatedBoards(nextInfo.related_boards)
        setIsEditorOpen(false)
        return
      }

      const { data, error } = await client.rpc<WriteResult>('board_set_brief', {
        board_id_param: boardId,
        password_attempt: boardPassword(boardId),
        brief_param: draft,
      })
      if (error || data !== 'ok') {
        setSaveError(
          data ? writeMessage(data, messages.writes.forbidden) : messages.writes.forbidden
        )
        return
      }
      const nextBrief = draft.slice(0, BRIEF_MAX_LENGTH).trim() || null
      setCached<CachedBoardInfo>(briefCacheKey(boardId), {
        brief: nextBrief,
        links: boardLinks,
        related_boards: relatedBoards,
      })
      setBrief(nextBrief)
      setIsEditorOpen(false)
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : messages.writes.forbidden)
    } finally {
      setIsSaving(false)
    }
  }

  if (isLoading) return <div className="h-9 px-3 pb-2" />
  if (brief === undefined) return null

  const hasContent =
    Boolean(brief) ||
    boardLinks.length > 0 ||
    relatedBoards.length > 0 ||
    cardLinksOnly.length > 0

  if (!hasContent && readOnly) return null

  return (
    <div className="px-3 pb-2">
      {!hasContent ? (
        <Button variant="ghost" size="sm" className="-ms-2.5 text-2xs" onClick={openEditor}>
          <Plus />
          {messages.board.addBrief}
        </Button>
      ) : (
        <section
          aria-label={messages.board.briefTitle}
          className="group rounded-panel border border-subtle bg-surface"
        >
          <div className="flex flex-nowrap items-center gap-1.5 px-2 py-1">
            <IconButton
              label={messages.board.briefTitle}
              size="sm"
              className="shrink-0"
              aria-expanded={!isCollapsed}
              icon={isCollapsed ? <ChevronRight className="rtl:rotate-180" /> : <ChevronDown />}
              onClick={toggleCollapsed}
            />
            <h2 className="min-w-0 truncate text-xs font-medium uppercase tracking-wide text-muted">
              {messages.board.briefTitle}
            </h2>

            {aggregatedLinks.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (isCollapsed) setIsCollapsed(false)
                  setShowAllLinks((v) => !v)
                }}
                className="focus-ring inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-tag border border-subtle bg-surface-raised px-2 py-0.5 text-2xs font-medium text-accent hover:border-strong"
              >
                <Link2 aria-hidden className="size-3" />
                <span>{format(messages.board.allLinksCount, { count: aggregatedLinks.length })}</span>
              </button>
            )}

            <div className="ms-auto flex shrink-0 items-center gap-1">
              {!readOnly && (
                <IconButton
                  label={messages.board.editBrief}
                  size="sm"
                  icon={<Pencil />}
                  className="opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                  onClick={openEditor}
                />
              )}
            </div>
          </div>

          {!isCollapsed && (
            <div className="space-y-2.5 px-2.5 pb-2.5">
              {brief && (
                <div
                  dir="auto"
                  className="prose max-h-40 max-w-none overflow-y-auto break-words text-sm scrollbar-thin"
                >
                  <MarkdownContent components={{ h1: 'h3' }}>{brief}</MarkdownContent>
                </div>
              )}

              {boardLinks.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {boardLinks.map((link) => {
                    if (!isSafeCardLinkUrl(link.url)) return null
                    const kind = getCardLinkKind(link.url)
                    const Icon = kind === 'tel' ? Phone : kind === 'mailto' ? Mail : Link2
                    const isExternal = kind === 'http'
                    return (
                      <span
                        key={link.id}
                        className="inline-flex min-w-0 max-w-full items-center rounded-control border border-subtle bg-surface-raised transition-colors duration-fast hover:border-strong sm:max-w-[20rem]"
                      >
                        <a
                          href={link.url}
                          target={isExternal ? '_blank' : undefined}
                          rel={isExternal ? 'noopener noreferrer' : undefined}
                          title={formatCardLinkDisplay(link.url)}
                          className="focus-ring inline-flex min-w-0 items-center gap-1.5 rounded-s-control px-2.5 py-1 text-xs font-medium text-accent hover:bg-surface-hover"
                        >
                          <Icon aria-hidden className="size-3.5 shrink-0" />
                          <span dir="auto" className="min-w-0 truncate">
                            <bdi dir="auto">{link.label}</bdi>
                          </span>
                          {isExternal && (
                            <ExternalLink
                              aria-hidden
                              className="size-3 shrink-0 opacity-70 rtl:scale-x-[-1]"
                            />
                          )}
                        </a>
                        <LinkCopyButton
                          url={link.url}
                          label={link.label}
                          compact
                          className="h-full w-6 rounded-none rounded-e-control border-s border-subtle"
                        />
                      </span>
                    )
                  })}
                </div>
              )}

              {relatedBoards.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 text-2xs font-medium text-subtle">
                    <FolderKanban aria-hidden className="size-3" />
                    {messages.board.connectedBoards}:
                  </span>
                  {relatedBoards.map((rel) => (
                    <Link
                      key={rel.id}
                      to={`/board?id=${rel.id}`}
                      className="focus-ring inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-tag border border-subtle bg-surface-raised px-2 py-0.5 text-2xs font-medium text-fg transition-colors duration-fast hover:border-strong hover:bg-surface-hover sm:max-w-[16rem]"
                    >
                      {rel.cover_image && (
                        <img
                          src={rel.cover_image}
                          alt=""
                          aria-hidden
                          className="size-3.5 shrink-0 rounded-sm object-contain"
                        />
                      )}
                      <span dir="auto" className="min-w-0 truncate">
                        <bdi dir="auto">{rel.name}</bdi>
                      </span>
                    </Link>
                  ))}
                </div>
              )}

              {(showAllLinks || (!brief && boardLinks.length === 0 && cardLinksOnly.length > 0)) &&
                aggregatedLinks.length > 0 && (
                  <div className="rounded-control border border-subtle bg-canvas/70 p-2">
                    <p className="mb-1.5 text-2xs font-medium uppercase tracking-wide text-muted">
                      {messages.board.allLinksHub}
                    </p>
                    <ul className="space-y-1">
                      {aggregatedLinks.map((item) => {
                        const kind = getCardLinkKind(item.url)
                        const Icon = kind === 'tel' ? Phone : kind === 'mailto' ? Mail : Link2
                        const isExternal = kind === 'http'
                        return (
                          <li
                            key={item.key}
                            className="flex flex-wrap items-center gap-2 text-xs"
                          >
                            <a
                              href={item.url}
                              target={isExternal ? '_blank' : undefined}
                              rel={isExternal ? 'noopener noreferrer' : undefined}
                              className="focus-ring inline-flex min-w-0 max-w-full items-center gap-1.5 font-medium text-accent hover:underline"
                            >
                              <Icon aria-hidden className="size-3 shrink-0" />
                              <span dir="auto" className="min-w-0 truncate">
                                <bdi dir="auto">{item.label}</bdi>
                              </span>
                              {isExternal && (
                                <ExternalLink
                                  aria-hidden
                                  className="size-3 shrink-0 opacity-70 rtl:scale-x-[-1]"
                                />
                              )}
                            </a>
                            <LinkCopyButton url={item.url} label={item.label} compact />
                            {item.card && (
                              <button
                                type="button"
                                onClick={() => onOpenCard?.(item.card!)}
                                className="focus-ring inline-flex min-w-0 max-w-full items-center gap-1 rounded-tag bg-surface px-1.5 py-0.5 text-2xs text-subtle hover:text-fg"
                              >
                                {typeof item.card.task_number === 'number' && (
                                  <span dir="ltr" className="shrink-0 font-mono">
                                    {format(messages.board.fromCardPrefix, {
                                      number: item.card.task_number,
                                    })}
                                  </span>
                                )}
                                <span dir="auto" className="min-w-0 truncate sm:max-w-[12rem]">
                                  <bdi dir="auto">{item.card.title}</bdi>
                                </span>
                              </button>
                            )}
                            {item.source === 'board' && (
                              <Badge variant="neutral">{messages.board.boardPinnedLinks}</Badge>
                            )}
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                )}
            </div>
          )}
        </section>
      )}

      <Modal
        open={isEditorOpen}
        onClose={() => setIsEditorOpen(false)}
        title={messages.board.briefTitle}
        size="lg"
      >
        <div className="space-y-4">
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label htmlFor="board-brief-text" className="block text-xs font-medium text-muted">
                {messages.board.briefTitle}
              </label>
              <Button
                variant="link"
                size="sm"
                className="h-auto px-0"
                onClick={() => setIsPreview(!isPreview)}
              >
                {isPreview ? messages.common.edit : messages.common.preview}
              </Button>
            </div>
            {isPreview ? (
              <div className="prose min-h-24 max-w-none rounded-control border border-subtle bg-surface px-2.5 py-2 text-sm">
                <MarkdownContent components={{ h1: 'h3' }}>{draft}</MarkdownContent>
              </div>
            ) : (
              <Textarea
                id="board-brief-text"
                ref={briefRef}
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value)
                  if (saveError) setSaveError('')
                }}
                placeholder={messages.board.briefPlaceholder}
                maxLength={BRIEF_MAX_LENGTH}
                className="text-[16px] sm:text-sm"
                aria-invalid={Boolean(saveError)}
                aria-describedby="board-brief-error"
              />
            )}
          </div>

          <div>
            <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted">
              <Link2 aria-hidden className="size-3.5" />
              <span>{messages.board.boardPinnedLinks}</span>
            </div>

            {draftLinks.length > 0 && (
              <ul className="mb-2 space-y-1.5">
                {draftLinks.map((link) => (
                  <li
                    key={link.id}
                    className="flex items-center gap-2 rounded-control border border-subtle bg-surface px-2.5 py-1.5 text-xs"
                  >
                    <Link2 aria-hidden className="size-3.5 shrink-0 text-accent" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-fg">{link.label}</p>
                      <p dir="ltr" className="truncate text-2xs text-subtle">
                        {formatCardLinkDisplay(link.url)}
                      </p>
                    </div>
                    <LinkCopyButton url={link.url} label={link.label} compact />
                    <IconButton
                      label={`${messages.board.removeLink}: ${link.label}`}
                      size="sm"
                      icon={<X />}
                      onClick={() =>
                        setDraftLinks((curr) => curr.filter((item) => item.id !== link.id))
                      }
                    />
                  </li>
                ))}
              </ul>
            )}

            <div className="mb-2 flex flex-wrap items-center gap-1">
              {messages.board.boardLinkPresets.map((preset) => {
                const active = newLinkLabel.trim().toLowerCase() === preset.toLowerCase()
                return (
                  <button
                    key={preset}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setNewLinkLabel(preset)}
                    className={cn(
                      'focus-ring rounded-tag border px-2 py-0.5 text-2xs font-medium transition-colors duration-fast',
                      active
                        ? 'border-accent bg-accent-soft text-accent'
                        : 'border-subtle bg-surface text-muted hover:border-strong hover:text-fg'
                    )}
                  >
                    {preset}
                  </button>
                )
              })}
              <button
                type="button"
                onClick={() => {
                  setNewLinkLabel('')
                  linkLabelRef.current?.focus()
                }}
                className="focus-ring rounded-tag border border-dashed border-subtle px-2 py-0.5 text-2xs font-medium text-subtle hover:border-strong hover:text-fg"
              >
                {messages.board.customLinkLabel}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1.4fr_auto]">
              <Input
                ref={linkLabelRef}
                aria-label={messages.board.linkLabelPlaceholder}
                value={newLinkLabel}
                onChange={(e) => setNewLinkLabel(e.target.value)}
                placeholder={messages.board.linkLabelPlaceholder}
                className="text-[16px] sm:text-sm"
              />
              <Input
                aria-label={messages.board.linkUrlPlaceholder}
                dir="ltr"
                value={newLinkUrl}
                onChange={(e) => {
                  const nextUrl = e.target.value
                  setNewLinkUrl(nextUrl)
                  if (!newLinkLabel.trim()) {
                    const suggested = normalizeCardLinkUrl(nextUrl)?.suggestedLabel
                    if (suggested) setNewLinkLabel(suggested)
                  }
                  if (linkError) setLinkError('')
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    handleAddDraftLink()
                  }
                }}
                placeholder={messages.board.linkUrlPlaceholder}
                className="text-[16px] sm:text-sm"
              />
              <Button type="button" size="sm" onClick={handleAddDraftLink} className="h-9 sm:h-auto">
                <Plus />
                {messages.board.addLink}
              </Button>
            </div>
            {linkError && (
              <p role="alert" className="mt-1 text-xs text-danger">
                {linkError}
              </p>
            )}
          </div>

          <div>
            <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted">
              <FolderKanban aria-hidden className="size-3.5" />
              <span>{messages.board.connectedBoards}</span>
            </div>
            {availableBoards.length > 0 ? (
              <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto scrollbar-thin">
                {availableBoards.map((board) => {
                  const selected = draftRelatedIds.includes(board.id)
                  return (
                    <button
                      key={board.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => toggleRelatedBoard(board.id)}
                      className={cn(
                        'focus-ring inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-control border px-2 py-1 text-xs transition-colors duration-fast sm:max-w-[16rem]',
                        selected
                          ? 'border-accent bg-accent-soft text-accent'
                          : 'border-subtle bg-surface text-muted hover:border-strong hover:text-fg'
                      )}
                    >
                      {board.cover_image && (
                        <img
                          src={board.cover_image}
                          alt=""
                          aria-hidden
                          className="size-3.5 shrink-0 rounded-sm object-contain"
                        />
                      )}
                      <span className="truncate">{board.name}</span>
                    </button>
                  )
                })}
              </div>
            ) : (
              <p className="text-xs text-subtle">{messages.board.noConnectedBoards}</p>
            )}
          </div>

          <p id="board-brief-error" role="alert" className="min-h-4 text-xs text-danger">
            {saveError}
          </p>
        </div>

        <ModalFooter>
          <Button variant="ghost" onClick={() => setIsEditorOpen(false)} disabled={isSaving}>
            {messages.common.cancel}
          </Button>
          <Button variant="primary" onClick={() => void save()} disabled={isSaving}>
            {isSaving ? messages.common.saving : messages.common.save}
          </Button>
        </ModalFooter>
      </Modal>
    </div>
  )
}
