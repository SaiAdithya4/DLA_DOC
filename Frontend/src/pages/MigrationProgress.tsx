import { useEffect, useState, useCallback, useMemo } from "react"
import { useNavigate } from "react-router-dom"
import {
  ArrowLeft,
  Home,
  Download,
  Activity,
  CheckCircle2,
  XCircle,
  WifiOff,
  LayoutGrid,
} from "lucide-react"
 
import ProgressBar from "../components/ProgressBar"
import TableCard, { parseTableStatus } from "../components/TableCard"
import LogsViewer from "../components/LogsViewer"
 
// Types matching the backend API response
interface MigrationStatusResponse {
  progress: number
  table_status: {
    table: string
    status?: string
    steps?: Record<string, string>
    source_row_count?: number | null
    target_row_count?: number | null
    duration_seconds?: number | null
    run_status?: string | null
  }[]
  logs: string[]
  log_file?: string
}
 
type StepStatus = "completed" | "in_progress" | "failed" | "pending"
 
interface ParsedTable {
  table: string
  displayName: string
  steps: { label: string; status: StepStatus }[]
  sourceRowCount?: number | null
  targetRowCount?: number | null
  durationSeconds?: number | null
}
 
type PipelineState = "idle" | "running" | "completed" | "failed" | "disconnected"
 
// ─── Log-based table status parser ───────────────────────────
// Since the backend's table_status is often empty (circular import bug),
// we derive table statuses by parsing the raw log lines.
 
function parseTablesFromLogs(logs: string[]): ParsedTable[] {
  const tables = new Map<string, {
    displayName: string
    extraction: StepStatus
    upload: StepStatus
    load: StepStatus
  }>()
 
  // Track which table is currently being processed (for Upload Successful which doesn't mention table name)
  let currentTable = ""
 
  for (const line of logs) {
    const lower = line.toLowerCase()
    const msgPart = line.split(" | ").slice(2).join(" | ").trim()
    const msgLower = msgPart.toLowerCase()
 
    // "Processing table Bikestores_raw.sales.staffs"
    const processingMatch = msgPart.match(/Processing table\s+(\S+)/i)
    if (processingMatch) {
      const fullName = processingMatch[1]
      currentTable = fullName
      if (!tables.has(fullName)) {
        // Extract a short display name like "sales.staffs"
        const parts = fullName.replace(/_raw/i, "").split(".")
        const displayName = parts.length >= 2 ? parts.slice(-2).join(".") : fullName
        tables.set(fullName, {
          displayName,
          extraction: "pending",
          upload: "pending",
          load: "pending",
        })
      }
      continue
    }
 
    // "Starting extraction for Bikestores.sales.staffs"
    const extractStartMatch = msgPart.match(/Starting extraction for\s+(\S+)/i)
    if (extractStartMatch) {
      const name = extractStartMatch[1]
      // Find matching table (could be without _raw prefix)
      const key = findTableKey(tables, name)
      if (key) {
        tables.get(key)!.extraction = "in_progress"
        currentTable = key
      }
      continue
    }
 
    // "Extraction completed for staffs"
    const extractDoneMatch = msgPart.match(/Extraction completed for\s+(\S+)/i)
    if (extractDoneMatch) {
      const shortName = extractDoneMatch[1]
      const key = findTableKeyByShort(tables, shortName) || currentTable
      if (key && tables.has(key)) {
        tables.get(key)!.extraction = "completed"
      }
      continue
    }
 
    // "Uploading ... to AWS S3" or "Uploading ... to Azure"
    if (msgLower.includes("uploading") && (msgLower.includes("to aws") || msgLower.includes("to azure") || msgLower.includes("s3") || msgLower.includes("blob"))) {
      if (currentTable && tables.has(currentTable)) {
        tables.get(currentTable)!.upload = "in_progress"
      }
      continue
    }
 
    // "Upload Successful"
    if (msgLower === "upload successful" || msgLower.includes("upload successful")) {
      if (currentTable && tables.has(currentTable)) {
        tables.get(currentTable)!.upload = "completed"
      }
      continue
    }
 
    // "Loading data into Snowflake table Bikestores_raw.sales.staffs"
    const loadStartMatch = msgPart.match(/Loading data into\s+\S+\s+table\s+(\S+)/i)
    if (loadStartMatch) {
      const name = loadStartMatch[1]
      const key = findTableKey(tables, name) || currentTable
      if (key && tables.has(key)) {
        tables.get(key)!.load = "in_progress"
      }
      continue
    }
 
    // "{'event': 'snowflake_load_complete', 'table': 'Bikestores_raw.sales.staffs', ... 'status': 'SUCCESS'}"
    if (msgLower.includes("snowflake_load_complete") || msgLower.includes("loading completed successfully")) {
      const tableMatch = msgPart.match(/'table':\s*'([^']+)'/i)
      if (tableMatch) {
        const name = tableMatch[1]
        const key = findTableKey(tables, name) || currentTable
        if (key && tables.has(key)) {
          tables.get(key)!.load = "completed"
        }
      } else if (currentTable && tables.has(currentTable)) {
        // "Snowflake Loading completed successfully" follows the event
        tables.get(currentTable)!.load = "completed"
      }
      continue
    }
 
    // Error detection: "Creating table Failed for staffs" or general errors
    if (lower.includes("error") && lower.includes("failed")) {
      if (currentTable && tables.has(currentTable)) {
        const t = tables.get(currentTable)!
        // Mark the current in-progress step as failed
        if (t.load === "in_progress") t.load = "failed"
        else if (t.upload === "in_progress") t.upload = "failed"
        else if (t.extraction === "in_progress") t.extraction = "failed"
      }
      continue
    }
  }
 
  // Convert map to array
  return Array.from(tables.entries()).map(([, data]) => ({
    table: data.displayName,
    displayName: data.displayName,
    steps: [
      { label: "Extraction", status: data.extraction },
      { label: "Upload", status: data.upload },
      { label: "Load", status: data.load },
    ],
  }))
}

function buildParsedTable(
  table: MigrationStatusResponse["table_status"][number]
): ParsedTable {
  const steps = table.steps || {}

  return {
    table: table.table,
    displayName: table.table,
    sourceRowCount: table.source_row_count,
    targetRowCount: table.target_row_count,
    durationSeconds: table.duration_seconds,
    steps: table.steps
      ? [
          { label: "Extraction", status: (steps.extraction || "pending") as StepStatus },
          { label: "Upload", status: (steps.upload || "pending") as StepStatus },
          { label: "Load", status: (steps.load || "pending") as StepStatus },
        ]
      : parseTableStatus(table.status || "pending"),
  }
}

function areSameTable(a: ParsedTable | undefined, b: ParsedTable): boolean {
  if (!a) return false

  return (
    a.table === b.table &&
    a.displayName === b.displayName &&
    a.sourceRowCount === b.sourceRowCount &&
    a.targetRowCount === b.targetRowCount &&
    a.durationSeconds === b.durationSeconds &&
    a.steps.length === b.steps.length &&
    a.steps.every((step, index) => (
      step.label === b.steps[index]?.label &&
      step.status === b.steps[index]?.status
    ))
  )
}
 
// Helper: find table key by full or partial name match
function findTableKey(
  tables: Map<string, any>,
  name: string
): string | undefined {
  // Exact match
  if (tables.has(name)) return name
  // Match ignoring _raw suffix: "Bikestores.sales.staffs" matches "Bikestores_raw.sales.staffs"
  for (const key of tables.keys()) {
    const normalizedKey = key.replace(/_raw/i, "").toLowerCase()
    const normalizedName = name.replace(/_raw/i, "").toLowerCase()
    if (normalizedKey === normalizedName) return key
  }
  return undefined
}
 
// Helper: find table key by short table name (e.g., "staffs")
function findTableKeyByShort(
  tables: Map<string, any>,
  shortName: string
): string | undefined {
  const lower = shortName.toLowerCase()
  for (const key of tables.keys()) {
    if (key.toLowerCase().endsWith(`.${lower}`)) return key
  }
  return undefined
}
 
// ─────────────────────────────────────────────────────────────
 
const MigrationProgress = () => {
  const navigate = useNavigate()
 
  // Core state
  const [logs, setLogs] = useState<string[]>([])
  const [tablesByName, setTablesByName] = useState<Record<string, ParsedTable>>({})
  const [tableOrder, setTableOrder] = useState<string[]>([])
  const [percentage, setPercentage] = useState(0)
  const [pipelineState, setPipelineState] = useState<PipelineState>("idle")
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)
  const [logFile, setLogFile] = useState("")

  const mergeIncomingTables = useCallback((incoming: MigrationStatusResponse["table_status"]) => {
    if (incoming.length === 0) return

    const nextOrder = incoming.map((table) => table.table)
    setTableOrder((prev) => {
      if (prev.length === nextOrder.length && prev.every((name, idx) => name === nextOrder[idx])) {
        return prev
      }
      return nextOrder
    })

    setTablesByName((prev) => {
      let changed = false
      const next = { ...prev }

      for (const table of incoming) {
        const parsed = buildParsedTable(table)
        if (!areSameTable(prev[parsed.table], parsed)) {
          next[parsed.table] = parsed
          changed = true
        }
      }

      return changed ? next : prev
    })
  }, [])

  const parsedTables: ParsedTable[] = useMemo(() => {
    if (tableOrder.length > 0) {
      return tableOrder
        .map((name) => tablesByName[name])
        .filter((table): table is ParsedTable => Boolean(table))
    }

    const liveTables = Object.values(tablesByName)
    if (liveTables.length > 0) return liveTables

    return parseTablesFromLogs(logs)
  }, [logs, tableOrder, tablesByName])

  const successfulTableCount = useMemo(() => (
    parsedTables.filter((table) => table.steps.every((step) => step.status === "completed")).length
  ), [parsedTables])

  const displayedLogs = useMemo(() => {
    if (pipelineState !== "completed" || parsedTables.length === 0) return logs

    const summaryLine = `Migration summary: ${successfulTableCount} of ${parsedTables.length} table${parsedTables.length !== 1 ? "s" : ""} migrated successfully.`
    return logs.at(-1) === summaryLine ? logs : [...logs, summaryLine]
  }, [logs, parsedTables, pipelineState, successfulTableCount])
 
  // Compute step counts
  const stepCounts = useMemo(() => {
    if (parsedTables.length === 0) return { completed: 0, total: 0 }
    let completed = 0
    let total = 0
    parsedTables.forEach((t) => {
      t.steps.forEach((step) => {
        total++
        if (step.status === "completed") completed++
      })
    })
    return { completed, total }
  }, [parsedTables])
 
  // Determine pipeline state from data
  const derivePipelineState = useCallback(
    (data: MigrationStatusResponse): PipelineState => {
      const hasFailedTable = data.table_status.some((table) =>
        String(table.status || "").toLowerCase().includes("failed")
      )

      if (hasFailedTable) return "failed"

      if (data.progress >= 100) return "completed"
 
      // Check if the very last log suggests failure
      const lastFewLogs = data.logs.slice(-3)
      const hasFatalError = lastFewLogs.some((log) => {
        const l = log.toLowerCase()
        return (l.includes("pipeline failed") || l.includes("fatal") ||
               (l.includes("error") && !l.includes("errors: 1") && !l.includes("non-critical")))
      })
 
      if (hasFatalError && data.progress > 0 && data.progress < 100) {
        return "failed"
      }
 
      if (data.logs.length > 0 || data.progress > 0) return "running"
 
      return "idle"
    },
    []
  )
 
  // Fetch migration status
  const fetchProgress = useCallback(async () => {
    try {
      const res = await fetch("http://localhost:8000/migration-status")
      const data: MigrationStatusResponse = await res.json()
 
      if (res.ok) {
        setLogs(data.logs || [])
        if ((data.table_status || []).length > 0) {
          mergeIncomingTables(data.table_status || [])
        } else if ((data.progress || 0) === 0 && (data.logs || []).length === 0) {
          setTablesByName({})
          setTableOrder([])
        }
        setPercentage(data.progress || 0)
        setPipelineState(derivePipelineState(data))
        setLogFile(data.log_file || "")
        setLastUpdated(new Date())
      }
    } catch {
      setPipelineState("disconnected")
    }
  }, [derivePipelineState, mergeIncomingTables])
 
  // Polling every 2 seconds
  useEffect(() => {
    fetchProgress()
    const interval = setInterval(fetchProgress, 2000)
    return () => clearInterval(interval)
  }, [fetchProgress])
 
  // Download .log file
  const downloadLogs = () => {
    window.open("http://localhost:8000/download-logs", "_blank")
  }
 
  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-100">
      {/* ============================================ */}
      {/* Navigation Header                           */}
      {/* ============================================ */}
      <header className="sticky top-0 z-50 bg-white/80 backdrop-blur-md border-b border-gray-200/60 shadow-sm">
        <div className="max-w-7xl mx-auto px-6 py-3 flex items-center justify-between">
          {/* Left: Navigation */}
          <div className="flex items-center gap-3">
            <button
              onClick={() => navigate("/")}
              className="flex items-center gap-1.5 text-gray-500 hover:text-indigo-600
                         px-3 py-1.5 rounded-lg hover:bg-indigo-50
                         transition-all duration-200 text-sm font-medium"
              title="Go to Home"
              id="nav-home"
            >
              <Home size={16} />
              <span className="hidden sm:inline">Home</span>
            </button>
 
            <button
              onClick={() => navigate(-1)}
              className="flex items-center gap-1.5 text-gray-500 hover:text-indigo-600
                         px-3 py-1.5 rounded-lg hover:bg-indigo-50
                         transition-all duration-200 text-sm font-medium"
              title="Go Back"
              id="nav-back"
            >
              <ArrowLeft size={16} />
              <span className="hidden sm:inline">Back</span>
            </button>
          </div>
 
          {/* Center: Title */}
          <div className="flex items-center gap-2">
            <Activity size={20} className="text-indigo-600" />
            <h1 className="text-lg font-bold text-gray-800">
              Pipeline Monitor
            </h1>
          </div>
 
          {/* Right: Status indicator */}
          <div className="flex items-center gap-2">
            {pipelineState === "running" && (
              <span className="flex items-center gap-1.5 text-xs font-medium text-amber-600 bg-amber-50 px-2.5 py-1 rounded-full">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500" />
                </span>
                Running
              </span>
            )}
            {pipelineState === "completed" && (
              <span className="flex items-center gap-1.5 text-xs font-medium text-emerald-600 bg-emerald-50 px-2.5 py-1 rounded-full">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                Complete
              </span>
            )}
            {pipelineState === "failed" && (
              <span className="flex items-center gap-1.5 text-xs font-medium text-red-600 bg-red-50 px-2.5 py-1 rounded-full">
                <span className="h-2 w-2 rounded-full bg-red-500" />
                Failed
              </span>
            )}
            {pipelineState === "disconnected" && (
              <span className="flex items-center gap-1.5 text-xs font-medium text-gray-500 bg-gray-100 px-2.5 py-1 rounded-full">
                <WifiOff size={12} />
                Disconnected
              </span>
            )}
            {lastUpdated && (
              <span className="text-xs text-gray-400 hidden md:inline">
                Updated {lastUpdated.toLocaleTimeString()}
              </span>
            )}
          </div>
        </div>
      </header>
 
      {/* ============================================ */}
      {/* Main Content                                */}
      {/* ============================================ */}
      <main className="max-w-7xl mx-auto px-6 py-8 space-y-8">
 
        {/* ---- Status Banners ---- */}
        {pipelineState === "completed" && (
          <div
            className="bg-gradient-to-r from-emerald-500 to-teal-500 text-white
                        rounded-2xl p-6 shadow-lg animate-slide-in-up
                        flex items-center gap-4"
            id="banner-success"
          >
            <CheckCircle2 size={36} className="flex-shrink-0" />
            <div>
              <h2 className="text-xl font-bold">Migration Completed Successfully</h2>
              <p className="text-emerald-100 text-sm mt-1">
                All tables have been extracted, uploaded, and loaded to the target.
              </p>
            </div>
          </div>
        )}
 
        {pipelineState === "failed" && (
          <div
            className="bg-gradient-to-r from-red-500 to-rose-500 text-white
                        rounded-2xl p-6 shadow-lg animate-slide-in-up
                        flex items-center gap-4"
            id="banner-error"
          >
            <XCircle size={36} className="flex-shrink-0" />
            <div>
              <h2 className="text-xl font-bold">Pipeline Failed</h2>
              <p className="text-red-100 text-sm mt-1">
                An error occurred during the migration. Check the logs below for details.
              </p>
            </div>
          </div>
        )}
 
        {pipelineState === "disconnected" && (
          <div
            className="bg-gradient-to-r from-gray-500 to-slate-500 text-white
                        rounded-2xl p-6 shadow-lg animate-slide-in-up
                        flex items-center gap-4"
            id="banner-disconnected"
          >
            <WifiOff size={36} className="flex-shrink-0" />
            <div>
              <h2 className="text-xl font-bold">Connection Lost</h2>
              <p className="text-gray-200 text-sm mt-1">
                Unable to reach the backend API. Retrying automatically...
              </p>
            </div>
          </div>
        )}
 
        {/* ---- Progress Bar Section ---- */}
        <section
          className="bg-white rounded-2xl shadow-md border border-gray-100 p-6 animate-fade-in"
          id="section-progress"
        >
          <ProgressBar
            percentage={percentage}
            completedSteps={stepCounts.completed}
            totalSteps={stepCounts.total}
          />
        </section>
 
        {/* ---- Table Status Section ---- */}
        <section id="section-tables">
          <div className="flex items-center gap-2 mb-4">
            <LayoutGrid size={20} className="text-gray-500" />
            <h2 className="text-lg font-semibold text-gray-800">Table Status</h2>
            {parsedTables.length > 0 && (
              <span className="text-xs text-gray-400 bg-gray-100 px-2 py-0.5 rounded-full">
                {parsedTables.length} table{parsedTables.length !== 1 ? "s" : ""}
              </span>
            )}
          </div>
 
          {parsedTables.length === 0 ? (
            <div
              className="bg-white rounded-2xl shadow-md border border-gray-100 p-12
                          flex flex-col items-center justify-center text-center"
            >
              <div className="w-16 h-16 rounded-full bg-indigo-50 flex items-center justify-center mb-4">
                <Activity size={28} className="text-indigo-400" />
              </div>
              <p className="text-gray-500 font-medium">
                Waiting for pipeline to start...
              </p>
              <p className="text-gray-400 text-sm mt-1">
                Table statuses will appear here once processing begins.
              </p>
              <div className="dot-pulse flex gap-1.5 mt-4">
                <span className="w-2 h-2 bg-indigo-300 rounded-full inline-block" />
                <span className="w-2 h-2 bg-indigo-300 rounded-full inline-block" />
                <span className="w-2 h-2 bg-indigo-300 rounded-full inline-block" />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {parsedTables.map((t, i) => (
                <TableCard
                  key={t.table}
                  tableName={t.table}
                  steps={t.steps}
                  index={i}
                  sourceRowCount={t.sourceRowCount}
                  targetRowCount={t.targetRowCount}
                  durationSeconds={t.durationSeconds}
                />
              ))}
            </div>
          )}
        </section>

        {/* ---- Pipeline Logs Section ---- */}
        <section id="section-logs">
          <LogsViewer logs={displayedLogs} />
        </section>

        {/* ---- Download Button ---- */}
        <section className="flex items-center gap-4" id="section-download">
          <button
            onClick={downloadLogs}
            className="inline-flex items-center gap-2
                       bg-gradient-to-r from-indigo-600 to-purple-600
                       hover:from-indigo-700 hover:to-purple-700
                       text-white px-6 py-3 rounded-xl
                       font-medium shadow-lg shadow-indigo-200
                       transition-all duration-200
                       hover:shadow-xl hover:-translate-y-0.5
                       active:translate-y-0 active:shadow-md"
            id="btn-download-logs"
            title={logFile ? `Download ${logFile.split(/[\\/]/).pop()}` : "Download this run's log file"}
          >
            <Download size={18} />
            Download Execution Log
          </button>
 
          {pipelineState === "completed" && (
            <button
              onClick={() => navigate("/")}
              className="inline-flex items-center gap-2
                         bg-white text-gray-600 border border-gray-200
                         hover:border-indigo-300 hover:text-indigo-600
                         px-6 py-3 rounded-xl font-medium
                         shadow-sm hover:shadow-md
                         transition-all duration-200"
              id="btn-new-migration"
            >
              <Home size={18} />
              Start New Migration
            </button>
          )}
        </section>
      </main>
 
      {/* ============================================ */}
      {/* Footer                                      */}
      {/* ============================================ */}
      <footer className="max-w-7xl mx-auto px-6 py-6 mt-4">
        <div className="border-t border-gray-200/60 pt-4 flex items-center justify-between text-xs text-gray-400">
          <span>Data Pipeline Monitor — DLA</span>
         {/* <span>Polling every 2s</span>*/}
        </div>
      </footer>
    </div>
  )
}
 
export default MigrationProgress
