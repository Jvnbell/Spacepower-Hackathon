import { useEffect, useRef, useState } from 'react'
import { chatApi, fmtTime, type ChatKind, type ChatMessage } from '../api'

type Entry = ChatMessage & { generator?: string; frame?: string; error?: boolean }

const SUGGESTIONS: Record<ChatKind, string[]> = {
  satellite: [
    "Over the selected time frame, what is the total impact to this satellite's orbit due to forecasted space weather?",
    'Why is this satellite rated at this risk level?',
    'What is the closest approach in this time frame?',
  ],
  launch: [
    'Is space weather a concern for this launch?',
    'How much altitude will the payload lose in its first 72 hours on orbit?',
    'Which course of action is recommended and why?',
  ],
  constellation: [
    'Which other constellation poses the most risk in this time frame?',
    'How will forecast space weather affect this constellation\'s orbits in this time frame?',
    'Is programmatic intervention recommended?',
  ],
}

export default function RiskChat({ kind, targetId, name, window }: { kind: ChatKind; targetId: string; name: string; window?: [string, string] }) {
  const [open, setOpen] = useState(false)
  const [logs, setLogs] = useState<Record<string, Entry[]>>({})
  const [pending, setPending] = useState<Record<string, boolean>>({})
  const [text, setText] = useState('')
  const end = useRef<HTMLDivElement>(null)
  const target = `${kind}:${targetId}`
  const log = logs[target] ?? []
  const busy = !!pending[target]
  const add = (e: Entry) => setLogs((all) => ({ ...all, [target]: [...(all[target] ?? []), e] }))
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [log.length, busy, open])

  const ask = (q: string) => {
    q = q.trim()
    if (!q || busy) return
    const history: ChatMessage[] = [...log.filter((e) => !e.error).map(({ role, content }) => ({ role, content })), { role: 'user', content: q }]
    add({ role: 'user', content: q })
    setText('')
    setPending((p) => ({ ...p, [target]: true }))
    chatApi.ask({ kind, target_id: targetId, window_start: window?.[0], window_end: window?.[1], messages: history })
      .then((a) => {
        const frame = a.time_frame ? `${fmtTime(a.time_frame.start)} → ${fmtTime(a.time_frame.end)}` : undefined
        add({ role: 'assistant', content: a.text, generator: a.generator, frame })
      })
      .catch((e) => add({ role: 'assistant', content: `Could not get an answer: ${e}`, error: true }))
      .finally(() => setPending((p) => ({ ...p, [target]: false })))
  }

  if (!open) {
    return <button className="chat-fab" onClick={() => setOpen(true)} data-tip={`Ask questions about the assessed risk of ${name}`}>Ask about this {kind}</button>
  }
  return (
    <aside className="chat-panel" aria-label="Mission risk assistant">
      <header className="chat-head">
        <div><div className="risk-selected">Risk assistant</div><b>{name}</b></div>
        <button className="chat-close" onClick={() => setOpen(false)} aria-label="Close assistant">×</button>
      </header>
      <div className="chat-log">
        {!log.length && (
          <div className="chat-intro">
            <p className="muted">Ask about the assessed risk of this {kind}{window ? ' over the selected time frame' : ''}. Answers use only this tab's assessment data.</p>
            {SUGGESTIONS[kind].map((s) => <button key={s} className="chat-suggest" onClick={() => ask(s)}>{s}</button>)}
          </div>
        )}
        {log.map((e, i) => (
          <div key={i} className={`chat-msg ${e.role}${e.error ? ' error' : ''}`}>
            <div className="chat-text">{e.content}</div>
            {e.generator && <small className="muted">{e.generator}{e.frame ? ` · ${e.frame}` : ''}</small>}
          </div>
        ))}
        {busy && <div className="chat-msg assistant pending">Thinking…</div>}
        <div ref={end} />
      </div>
      <form className="chat-input" onSubmit={(e) => { e.preventDefault(); ask(text) }}>
        <textarea value={text} rows={2} maxLength={2000} placeholder={`Ask about ${name}…`} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(text) } }} />
        <button type="submit" disabled={busy || !text.trim()}>Send</button>
      </form>
      <small className="chat-foot muted">Screening aid built on public data. Verify before acting.</small>
    </aside>
  )
}
