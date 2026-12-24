import React from "react"
import { Skeleton } from "./skeleton"

export function SkeletonTableRows({ rows = 7, cols = 5 }) {
  return (
    <>
      {Array.from({ length: rows }).map((_, i) => (
        <tr key={i}>
          {Array.from({ length: cols }).map((_, j) => (
            <td key={j} className="px-3 py-3">
              <Skeleton className={`h-4 rounded ${j === 0 ? 'w-2/5' : 'w-4/5'}`} />
            </td>
          ))}
        </tr>
      ))}
    </>
  )
}

export function SkeletonGridCards({ count = 6 }) {
  return (
    <>
      {Array.from({ length: count }).map((_, i) => (
        <Skeleton key={i} className="h-32 rounded-xl" />
      ))}
    </>
  )
}

export function SkeletonFormSection({ fields = 4 }) {
  return (
    <>
      {Array.from({ length: fields }).map((_, i) => (
        <div key={i} className="space-y-1">
          <Skeleton className="h-3 w-20 rounded" />
          <Skeleton className="h-9 w-full rounded-md" />
        </div>
      ))}
    </>
  )
}
