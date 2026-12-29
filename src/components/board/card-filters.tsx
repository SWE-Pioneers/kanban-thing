'use client'

import { useState } from 'react'
import { ChevronDown, ChevronRight, Search, X } from 'lucide-react'
import { Badge, Button, IconButton, Input, Select } from '@/components/ui'
import { useI18n } from '@/contexts/locale-context'
import { LABEL_COLOR_NAMES } from '@/lib/colors'
import {
  ALL_COLUMNS,
  ANY_COLOR,
  ANY_TAG,
  DEFAULT_CARD_FILTERS,
  hasCardFilters,
  NO_COLOR,
  type CardDueFilter,
  type CardFilters as CardFiltersState,
} from '@/lib/card-filters'
import type { BoardTag, Column } from '@/types'

const COLLAPSED_STORAGE_KEY = 'wingkanban.filters.collapsed'

function readCollapsed(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(COLLAPSED_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

interface CardFiltersProps {
  columns: Column[]
  colors: string[]
  tags?: BoardTag[]
  filters: CardFiltersState
  totalCount: number
  visibleCount: number
  onChange: (filters: CardFiltersState) => void
}

const plural = (count: number, noun: string) => `${noun}${count === 1 ? '' : 's'}`

const colorLabel = (color: string) =>
  LABEL_COLOR_NAMES[color as keyof typeof LABEL_COLOR_NAMES] ?? color

export default function CardFilters({
  columns,
  colors,
  tags = [],
  filters,
  totalCount,
  visibleCount,
  onChange,
}: CardFiltersProps) {
  const { locale, messages, format } = useI18n()
  const isAr = locale === 'ar'
  const active = hasCardFilters(filters)
  const [isCollapsed, setIsCollapsed] = useState<boolean>(readCollapsed)

  const toggleCollapsed = () => {
    const next = !isCollapsed
    setIsCollapsed(next)
    try {
      if (next) window.localStorage.setItem(COLLAPSED_STORAGE_KEY, '1')
      else window.localStorage.removeItem(COLLAPSED_STORAGE_KEY)
    } catch {
      // Ignore storage errors in restricted browsing modes
    }
  }

  const resultText =
    totalCount === 0
      ? isAr
        ? 'لا توجد بطاقات على هذه اللوحة بعد.'
        : 'No cards on this board yet.'
      : active
        ? visibleCount === 0
          ? isAr
            ? 'لا توجد بطاقات تطابق هذه المرشحات.'
            : 'No cards match these filters.'
          : isAr
            ? format(messages.views.filterMatches, { shown: visibleCount, total: totalCount })
            : `${visibleCount} of ${totalCount} ${plural(totalCount, 'card')} shown`
        : isAr
          ? `${totalCount} بطاقة على هذه اللوحة`
          : `${totalCount} ${plural(totalCount, 'card')} on this board`

  const setFilter = <Key extends keyof CardFiltersState>(
    key: Key,
    value: CardFiltersState[Key]
  ) => {
    onChange({ ...filters, [key]: value })
  }

  const toggleLabel = isAr
    ? isCollapsed
      ? 'إظهار البحث والتصفية'
      : 'إخفاء البحث والتصفية'
    : isCollapsed
      ? 'Expand search and filters'
      : 'Collapse search and filters'

  return (
    <section
      role="search"
      aria-label={isAr ? 'البحث وتصفية البطاقات' : 'Card search and filters'}
      className="mx-3 mb-2 rounded-panel border border-subtle bg-surface"
    >
      <div className="flex flex-wrap items-center gap-1.5 px-2 py-1.5">
        <IconButton
          label={toggleLabel}
          size="sm"
          aria-expanded={!isCollapsed}
          icon={isCollapsed ? <ChevronRight className="rtl:rotate-180" /> : <ChevronDown />}
          onClick={toggleCollapsed}
        />
        <button
          type="button"
          onClick={toggleCollapsed}
          className="focus-ring inline-flex items-center gap-1.5 rounded-control px-1 py-0.5 text-xs font-medium text-muted hover:text-fg"
        >
          <Search aria-hidden className="size-3.5 text-subtle" />
          <span>{isAr ? 'ابحث في البطاقات' : 'Search cards'}</span>
        </button>

        {active && (
          <Badge variant="accent" className="text-2xs">
            {isAr ? 'نشط' : 'Active'}
          </Badge>
        )}

        <p role="status" aria-live="polite" className="ms-auto text-2xs text-subtle">
          {resultText}
        </p>

        {isCollapsed && active && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onChange(DEFAULT_CARD_FILTERS)}
            className="h-6 px-2 text-2xs"
          >
            <X aria-hidden className="size-3" />
            {messages.views.filterClear}
          </Button>
        )}
      </div>

      {!isCollapsed && (
        <div className="border-t border-subtle px-2.5 pb-2 pt-2">
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[14rem] flex-[2]">
              <label htmlFor="card-search" className="mb-1 block text-2xs font-medium text-muted">
                {isAr ? 'ابحث في البطاقات' : 'Search cards'}
              </label>
              <div className="relative">
                <Search
                  aria-hidden
                  className="pointer-events-none absolute start-2 top-1/2 size-3.5 -translate-y-1/2 text-subtle"
                />
                <Input
                  id="card-search"
                  value={filters.search}
                  onChange={(event) => setFilter('search', event.target.value)}
                  placeholder={messages.views.filterSearchPlaceholder}
                  className="ps-8"
                  aria-describedby="card-filter-help"
                />
              </div>
            </div>

            <div className="min-w-[9rem] flex-1">
              <label
                htmlFor="card-filter-column"
                className="mb-1 block text-2xs font-medium text-muted"
              >
                {messages.board.columnLabel}
              </label>
              <Select
                id="card-filter-column"
                value={filters.columnId}
                onChange={(event) => setFilter('columnId', event.target.value)}
                aria-describedby="card-filter-help"
              >
                <option value={ALL_COLUMNS}>{isAr ? 'كل الأعمدة' : 'All columns'}</option>
                {columns.map((column) => (
                  <option key={column.id} value={column.id}>
                    {column.name}
                  </option>
                ))}
              </Select>
            </div>

            <div className="min-w-[9rem] flex-1">
              <label htmlFor="card-filter-due" className="mb-1 block text-2xs font-medium text-muted">
                {messages.board.dueDate}
              </label>
              <Select
                id="card-filter-due"
                value={filters.due}
                onChange={(event) => setFilter('due', event.target.value as CardDueFilter)}
                aria-describedby="card-filter-help"
              >
                <option value="all">{messages.views.filterAllDue}</option>
                <option value="scheduled">{messages.views.filterHasDue}</option>
                <option value="unscheduled">{messages.views.filterNoDue}</option>
                <option value="overdue">{messages.views.filterOverdue}</option>
              </Select>
            </div>

            <div className="min-w-[9rem] flex-1">
              <label
                htmlFor="card-filter-color"
                className="mb-1 block text-2xs font-medium text-muted"
              >
                {messages.board.colour}
              </label>
              <Select
                id="card-filter-color"
                value={filters.color}
                onChange={(event) => setFilter('color', event.target.value)}
                aria-describedby="card-filter-help"
              >
                <option value={ANY_COLOR}>{messages.views.filterAllColours}</option>
                <option value={NO_COLOR}>{messages.board.noColour}</option>
                {colors.map((color) => (
                  <option key={color} value={color}>
                    {colorLabel(color)}
                  </option>
                ))}
              </Select>
            </div>

            {tags.length > 0 && (
              <div className="min-w-[9rem] flex-1">
                <label
                  htmlFor="card-filter-tag"
                  className="mb-1 block text-2xs font-medium text-muted"
                >
                  {messages.views.filterLabel}
                </label>
                <Select
                  id="card-filter-tag"
                  value={filters.tagId ?? ANY_TAG}
                  onChange={(event) => setFilter('tagId', event.target.value)}
                  aria-describedby="card-filter-help"
                >
                  <option value={ANY_TAG}>{messages.views.filterAllLabels}</option>
                  {tags.map((tag) => (
                    <option key={tag.id} value={tag.id}>
                      {tag.name}
                    </option>
                  ))}
                </Select>
              </div>
            )}

            <Button
              variant="ghost"
              size="sm"
              onClick={() => onChange(DEFAULT_CARD_FILTERS)}
              disabled={!active}
              className="shrink-0"
            >
              <X aria-hidden />
              {messages.views.filterClear}
            </Button>
          </div>

          <p id="card-filter-help" className="mt-1.5 text-2xs text-subtle">
            {isAr
              ? 'ابحث في العناوين والأوصاف. المرشحات تغيّر ما يُعرض فقط.'
              : 'Search titles and descriptions. Filters only change what is shown.'}
          </p>
        </div>
      )}
    </section>
  )
}
