import { useEffect, useRef, useState, useCallback, type ReactNode } from "react"
import { Terminal } from "lucide-react"

interface LogsViewerProps {
  logs: string[]
}

/**
 * Classifies a log line for color highlighting.
 */

function getLogLineClass(line: string): string {
  const lower = line.toLowerCase()
  if (lower.includes("error") || lower.includes("exception") || lower.includes("failed")) {
    return "text-red-400 font-semibold"
  }
  if (lower.includes("warn") || lower.includes("warning")) {
    return "text-yellow-400 font-semibold"
  }
  if (lower.includes("success") || lower.includes("completed") || lower.includes("done")) {
    return "text-emerald-400 font-semibold"
  }
  return ""
}

function formatLogLine(line: string): ReactNode {
  return <>{line.replace(/^\[?\d{4}-\d{2}-\d{2}[\sT]\d{2}:\d{2}:\d{2}[,.]?\d*\]?\s?/, "")}</>
}


const LogsViewer = ({ logs }: LogsViewerProps) => {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [isUserScrolling, setIsUserScrolling] = useState(false)

  const scrollToLatest = useCallback((behavior: ScrollBehavior = "smooth") => {
    const container = scrollRef.current
    if (!container) return

    container.scrollTo({
      top: container.scrollHeight,
      behavior,
    })
  }, [])

  /**
   * Detect if user is near the bottom of the scroll container.
   * Only auto-scroll if user hasn't scrolled away.
   */
  const handleScroll = useCallback(() => {
    const container = scrollRef.current
    if (!container) return

    const { scrollTop, scrollHeight, clientHeight } = container
    const distanceFromBottom = scrollHeight - scrollTop - clientHeight
    const isNearBottom = distanceFromBottom < 60

    if (!isNearBottom) {
      setIsUserScrolling(true)
    } else {
      setIsUserScrolling(false)
    }
  }, [])

  // Auto-scroll only inside the log panel, and only while the user is already at the latest line.
  useEffect(() => {
    if (!isUserScrolling) {
      scrollToLatest()
    }
  }, [logs, isUserScrolling, scrollToLatest])

  const isEmpty = logs.length === 0

  return (
    <div className="w-full">
      {/* Header */}
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <Terminal size={18} className="text-gray-500" />
          <h2 className="text-lg font-semibold text-gray-800">Pipeline Logs</h2>
        </div>
        <div className="flex items-center gap-3">
          {isUserScrolling && (
            <button
              onClick={() => {
                setIsUserScrolling(false)
                scrollToLatest()
              }}
              className="text-xs text-indigo-500 hover:text-indigo-700 bg-indigo-50 px-2 py-1 rounded-md transition-colors"
            >
              ↓ Jump to latest
            </button>
          )}
          {!isEmpty && (
            <span className="text-xs text-gray-400 font-mono">
              {logs.length} line{logs.length !== 1 ? "s" : ""}
            </span>
          )}
        </div>
      </div>

      {/* Log container */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className={`
          bg-gray-900 rounded-xl border border-gray-700/50
          p-4 h-72 overflow-y-auto overflow-x-hidden
          font-mono text-sm leading-relaxed
          custom-scrollbar
          transition-all duration-300
        `}
        style={{ fontFamily: "'JetBrains Mono', 'Fira Code', monospace" }}
      >
        {isEmpty ? (
          <div className="flex flex-col items-center justify-center h-full text-gray-500">
            <Terminal size={32} className="mb-3 text-gray-600" />
            <p className="text-gray-400 mb-1">Waiting for logs...</p>
            <div className="dot-pulse flex gap-1 mt-2">
              <span className="w-2 h-2 bg-gray-500 rounded-full inline-block" />
              <span className="w-2 h-2 bg-gray-500 rounded-full inline-block" />
              <span className="w-2 h-2 bg-gray-500 rounded-full inline-block" />
            </div>
          </div>
        ) : (
          <>
            {logs.map((line, i) => (
              <div
                key={`${i}-${line}`}
                className={`
                  py-1 text-gray-300 hover:bg-gray-800/50
                  rounded px-1 -mx-1 transition-colors duration-150
                  ${getLogLineClass(line)}
                `}
              >
                <span className="text-gray-600 select-none mr-3 text-xs">
                  {String(i + 1).padStart(3, " ")}
                </span>
                {formatLogLine(line)}
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  )
}

export default LogsViewer
