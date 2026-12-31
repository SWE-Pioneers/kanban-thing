"use client"

import { useEffect, useState } from "react"
import {
  BrandGlyph,
  CLAUDE,
  CURSOR,
  OPENAI,
  VS_CODE,
} from "@/components/brand-icons"
import { useReducedMotion } from "@/hooks/use-reduced-motion"
import { cn } from "@/lib/utils"

const ICONS = [CLAUDE, OPENAI, CURSOR, VS_CODE]

const HOLD_MS = 2200

export function BrandCycle({ className }: { className?: string }) {
  const reduceMotion = useReducedMotion()
  const [index, setIndex] = useState(0)

  useEffect(() => {
    if (reduceMotion) return
    const timer = setInterval(
      () => setIndex((current) => (current + 1) % ICONS.length),
      HOLD_MS
    )
    return () => clearInterval(timer)
  }, [reduceMotion])

  return (
    <span
      aria-hidden
      className={cn("relative inline-block size-[0.8em] align-[-0.06em]", className)}
    >
      <span
        key={index}
        className="absolute inset-0 animate-in fade-in-0 slide-in-from-bottom-1 duration-300"
      >
        <BrandGlyph icon={ICONS[index]} className="size-full" />
      </span>
    </span>
  )
}
