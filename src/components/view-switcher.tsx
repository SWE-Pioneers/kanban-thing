'use client'

import { LayoutGrid, Calendar, Clock, Activity, StickyNote } from 'lucide-react'
import { Button } from '@/components/ui'
import { useI18n } from '@/contexts/locale-context'
import { cn } from '@/lib/utils'

const VIEWS = [
  { id: 'kanban', key: 'board', icon: LayoutGrid },
  { id: 'calendar', key: 'calendar', icon: Calendar },
  { id: 'timeline', key: 'timeline', icon: Clock },
  { id: 'pulse', key: 'pulse', icon: Activity },
  { id: 'notes', key: 'notes', icon: StickyNote },
] as const

export type BoardView = (typeof VIEWS)[number]['id']

interface ViewSwitcherProps {
  currentView: BoardView
  onViewChange: (view: BoardView) => void
  boardId: string
}

export default function ViewSwitcher({ currentView, onViewChange }: ViewSwitcherProps) {
  const { locale, messages } = useI18n()

  return (
    <div
      role="tablist"
      aria-label={locale === 'ar' ? 'عرض اللوحة' : 'Board view'}
      className="flex w-full max-w-full items-center gap-0.5 overflow-x-auto overscroll-x-contain rounded-control border border-subtle bg-surface p-0.5 scrollbar-none sm:inline-flex sm:w-auto"
    >
      {VIEWS.map(({ id, key, icon: Icon }) => (
        <Button
          key={id}
          role="tab"
          aria-selected={currentView === id}
          variant="ghost"
          size="sm"
          onClick={() => onViewChange(id)}
          className={cn(
            'shrink-0 whitespace-nowrap',
            currentView === id && 'bg-accent-soft text-accent hover:bg-accent-soft hover:text-accent'
          )}
        >
          <Icon />
          {messages.views[key]}
        </Button>
      ))}
    </div>
  )
}
