import { Suspense, lazy } from 'react'
import type { Components } from 'react-markdown'
import { cn } from '@/lib/utils'

const ReactMarkdown = lazy(() => import('react-markdown'))

export interface MarkdownContentProps {
  children: string
  components?: Components
  className?: string
}

export function MarkdownContent({ children, components, className }: MarkdownContentProps) {
  return (
    <Suspense fallback={<div className={cn('whitespace-pre-wrap', className)}>{children}</div>}>
      <ReactMarkdown className={className} components={components}>
        {children}
      </ReactMarkdown>
    </Suspense>
  )
}
