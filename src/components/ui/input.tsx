import * as React from "react"

import { cn } from "@/lib/utils"

export const fieldClass =
  "focus-ring w-full rounded-control border border-subtle bg-surface-raised text-fg placeholder:text-subtle transition-colors duration-fast ease-out disabled:cursor-not-allowed disabled:opacity-45 aria-[invalid=true]:border-danger"

const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, type = "text", ...props }, ref) => (
    <input
      ref={ref}
      type={type}
      className={cn(
        fieldClass,
        "min-h-11 px-3 text-[16px] sm:min-h-0 sm:h-8 sm:px-2.5 sm:text-sm",
        className
      )}
      {...props}
    />
  )
)
Input.displayName = "Input"

export { Input }
