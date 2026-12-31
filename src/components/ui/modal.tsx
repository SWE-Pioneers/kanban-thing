"use client"

import * as React from "react"
import * as Dialog from "@radix-ui/react-dialog"
import { X } from "lucide-react"

import { cn } from "@/lib/utils"
import { useI18n } from "@/contexts/locale-context"
import { IconButton } from "./icon-button"

const sizes = {
  sm: "max-w-sm",
  md: "max-w-lg",
  lg: "max-w-2xl",
}

interface ModalProps {
  open: boolean
  onClose: () => void
  title: string
  /** Screen-reader context and, when set, visible sub-heading. */
  description?: string
  size?: keyof typeof sizes
  className?: string
  children: React.ReactNode
}

export function Modal({
  open,
  onClose,
  title,
  description,
  size = "md",
  className,
  children,
}: ModalProps) {
  const { messages } = useI18n()
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-overlay duration-fast data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=open]:fade-in-0 data-[state=closed]:fade-out-0" />
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
          <Dialog.Content
            {...(description ? {} : { "aria-describedby": undefined })}
            className={cn(
              "pointer-events-auto relative flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-panel border border-subtle bg-surface-raised shadow-modal duration-fast data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=open]:fade-in-0 data-[state=closed]:fade-out-0 data-[state=open]:zoom-in-95 data-[state=closed]:zoom-out-95",
              sizes[size],
              className
            )}
          >
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-subtle px-4 py-3 sm:gap-4 sm:px-5 sm:py-3.5">
              <div className="min-w-0 flex-1">
                <Dialog.Title dir="auto" className="line-clamp-2 break-words text-md font-semibold text-fg">
                  {title}
                </Dialog.Title>
                {description && (
                  <Dialog.Description className="mt-0.5 text-xs text-muted">
                    {description}
                  </Dialog.Description>
                )}
              </div>
              <Dialog.Close asChild>
                <IconButton
                  label={messages.common.close}
                  size="sm"
                  icon={<X />}
                  className="-me-1 -mt-1 min-h-11 min-w-11 shrink-0 sm:mt-0.5 sm:min-h-0 sm:min-w-0"
                />
              </Dialog.Close>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3.5 sm:px-5 sm:py-4 scrollbar-thin">
              {children}
            </div>
          </Dialog.Content>
        </div>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export const ModalFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      "mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-subtle pt-4",
      className
    )}
    {...props}
  />
)
