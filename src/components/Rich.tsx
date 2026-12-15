import { Fragment } from 'react'
import { parseRuns } from '../lib/richText.ts'

/** A task name (or any text) with its **bold** and __underline__ marks shown as bold and underlined. */
export default function Rich({ text }: { text: string | null | undefined }) {
  if (!text) return null
  // One inline box, so a flex container (board cards, list rows) doesn't split the styled words apart.
  return (
    <span className="rich">
      {parseRuns(text).map((r, i) => {
        let el = <Fragment key={i}>{r.t}</Fragment>
        if (r.u) el = <u key={i}>{el}</u>
        if (r.b) el = <b key={i} className="rich-b">{el}</b>
        return el
      })}
    </span>
  )
}
