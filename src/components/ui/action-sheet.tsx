'use client'

import * as React from 'react'
import { cn } from '@/lib/utils'
import { Modal } from './modal'

export interface ActionSheetItem {
  label: string
  icon?: React.ReactNode
  destructive?: boolean
  disabled?: boolean
  onSelect: () => void
}

interface ActionSheetProps {
  open: boolean
  onClose: () => void
  title: string
  description?: string
  items: ActionSheetItem[]
}

export function ActionSheet({
  open,
  onClose,
  title,
  description,
  items,
}: ActionSheetProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      size="sm"
      className="max-sm:bottom-0 max-sm:left-0 max-sm:right-0 max-sm:top-auto max-sm:w-full max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-b-none max-sm:rounded-t-panel"
    >
      <div className="-mx-2 flex flex-col gap-1" role="menu" aria-label={title}>
        {items.map((item, idx) => (
          <button
            key={`${item.label}-${idx}`}
            type="button"
            role="menuitem"
            disabled={item.disabled}
            onClick={() => {
              onClose()
              item.onSelect()
            }}
            className={cn(
              'focus-ring flex min-h-[44px] w-full items-center gap-3 rounded-control px-3 py-2 text-start text-sm font-medium transition-colors duration-fast disabled:pointer-events-none disabled:opacity-50',
              item.destructive
                ? 'text-danger hover:bg-danger-soft'
                : 'text-fg hover:bg-surface-hover'
            )}
          >
            {item.icon && (
              <span aria-hidden className="flex size-4 shrink-0 items-center justify-center">
                {item.icon}
              </span>
            )}
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
          </button>
        ))}
      </div>
    </Modal>
  )
}
