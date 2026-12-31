import * as React from "react"
import { ChevronDown } from "lucide-react"

import { cn } from "@/lib/utils"
import { fieldClass } from "./input"

const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(({ className, children, ...props }, ref) => (
  <div className="relative min-w-0">
    <select
      ref={ref}
      className={cn(
        fieldClass,
        "min-h-11 w-full min-w-0 appearance-none bg-none ps-3 pe-8 text-[16px] sm:min-h-0 sm:h-8 sm:ps-2.5 sm:text-sm",
        className
      )}
      {...props}
    >
      {children}
    </select>
    <ChevronDown
      aria-hidden
      className="pointer-events-none absolute end-2.5 top-1/2 size-3.5 -translate-y-1/2 text-subtle sm:end-2"
    />
  </div>
))
Select.displayName = "Select"

export { Select }
