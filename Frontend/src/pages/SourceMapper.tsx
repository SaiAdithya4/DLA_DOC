import { useEffect, useState } from "react"
import { useNavigate } from "react-router-dom"

const SourceMapper = () => {

const navigate = useNavigate()

const [tables, setTables] = useState<any[]>([])
const [selectedSchema,setSelectedSchema] = useState("")
const [selectedTables,setSelectedTables] = useState<string[]>([])
const [search,setSearch] = useState("")
const [toast,setToast] = useState("")
const [isLoading, setIsLoading] = useState(false)

// Config retrieved from localStorage
const source = (localStorage.getItem("selectedSource") || "").toLowerCase()
const cloud = (localStorage.getItem("selectedCloud") || "").toLowerCase()
const target = (localStorage.getItem("selectedTarget") || "").toLowerCase()
 
useEffect(() => {
  if (source && cloud && target) {
    fetchMetadata()
  }
}, [source, cloud, target])

const fetchMetadata = async () => {
  setIsLoading(true)
  try {
    const response = await fetch(`http://localhost:8000/fetch-metadata?source=${source}&cloud=${cloud}&target=${target}`)
    const data = await response.json()
    if (response.ok) {
      // Map back-end keys to front-end expectation if needed
      // Expected backend: TABLE_SCHEMA, TABLE_NAME, PRIMARY_KEY_COLUMNS
      const mappedTables = data.map((t: any) => ({
        database: t.DB_NAME || t.DATABASE || t.database || "",
        schema: t.TABLE_SCHEMA || t.SCHEMA || t.schema,
        table: t.TABLE_NAME || t.TABLE || t.table,
        primaryKey: t.PRIMARY_KEY_COLUMNS || t.PRIMARY_KEY || t.primaryKey || ""
      }))
      console.log("Calling API with:", source, cloud, target)
      setTables(mappedTables)
    } else {
      setToast(`Error: ${data.detail || "Failed to fetch metadata"}`)
    }
  } catch (err) {
    setToast("Network error fetching metadata")
  }
  setIsLoading(false)
}

const schemas = [...new Set(tables.map(t=>t.schema))]

const filteredTables =
tables
.filter(t=>t.schema===selectedSchema)
.filter(t=>t.table.toLowerCase().includes(search.toLowerCase()))


const toggleTable = (table:string)=>{

if(selectedTables.includes(table)){

setSelectedTables(
selectedTables.filter(t=>t!==table)
)

}else{

setSelectedTables([...selectedTables,table])

}

}


const handleSave = async () => {

    const selections = tables.filter(t => selectedTables.includes(t.table))

    if (selections.length === 0) {
        setToast("Please select at least one table.")
        return
    }

    const invalidSelection = selections.find(
        s => !s.database || !s.schema || !s.table
    )

    if (invalidSelection) {
        setToast("Metadata is missing database name. Fetch metadata again before starting migration.")
        return
    }

    const payload = {
    source: source,
    selections: selections.map(s => ({
        source: source.toUpperCase(),
        database: s.database,
        schema_name: s.schema,
        table: s.table,
        primary_key: s.primaryKey || ""
    }))
}

    try {

        const response = await fetch("http://localhost:8000/save-metadata", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
        })

        const res = await response.json()

        if (!response.ok) {
            setToast(`Error saving metadata: ${res.detail}`)
            return
        }

        setToast("Metadata saved. Starting Migration...")

        await handleStartExtraction()

    } catch (err) {

        setToast("Network error saving metadata")

    }
}

const handleStartExtraction = async () => {

    const payload = {
        source: source,
        cloud: cloud,
        target: target,
        metadata_filename: `${source}_metadata.csv`
    }

    try {

        const response = await fetch("http://localhost:8000/start-extraction", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
        })

        const res = await response.json()

        if (response.ok) {

            if (response.ok) {
                navigate("/progress")   // 🚀 redirect to new page
            } else {
                setToast(`Migration failed: ${res.detail}`)
            }
        } else {

            setToast(`Migration failed: ${res.detail}`)

        }

    } catch (err) {

        setToast("Network error starting Migration")

    }

}


return(

<div className="min-h-screen bg-gradient-to-br from-indigo-50 to-blue-100 p-10">


{/* TOAST */}

{toast && (

<div className="fixed top-5 right-5 bg-green-600 text-white px-6 py-3 rounded-lg shadow-lg">
{toast}
</div>

)}


{/* TITLE */}

<h1 className="text-4xl font-bold text-center mb-10 text-gray-800">

Source Mapper

</h1>



{/* MAIN CARD */}

<div className="bg-white rounded-2xl shadow-xl p-8 max-w-5xl mx-auto">


{/* SCHEMA SELECTION */}

<div className="mb-6">

<label className="font-semibold text-gray-700">
Select Schema
</label>

<select
className="input mt-2"
value={selectedSchema}
onChange={(e)=>{

setSelectedSchema(e.target.value)
setSelectedTables([])

}}
>

<option value="">Choose Schema</option>

{schemas.map(s=>(
<option key={s}>{s}</option>
))}

</select>

</div>



{/* SEARCH BAR */}

{selectedSchema && (
<div className="space-y-4">
<input
placeholder="Search tables..."
className="input"
value={search}
onChange={(e)=>setSearch(e.target.value)}
/>

{isLoading && <div className="text-center py-4 text-indigo-600 font-medium">Fetching tables from source...</div>}
</div>
)}



{/* TABLE LIST */}

{selectedSchema && !isLoading && (

<div className="grid grid-cols-2 gap-4 max-h-96 overflow-y-auto border rounded-lg p-4">

{filteredTables.map(t=>(

<label
key={t.table}
className="flex items-center gap-3 bg-gray-50 p-3 rounded-lg hover:bg-blue-50 cursor-pointer transition"
>

<input
type="checkbox"
checked={selectedTables.includes(t.table)}
onChange={()=>toggleTable(t.table)}
/>

<span className="font-medium">{t.table}</span>

</label>

))}

</div>

)}



{/* SELECTED TABLE COUNT */}

{selectedTables.length > 0 && (

<div className="mt-4 text-sm text-gray-600">
Selected Tables: <b>{selectedTables.length}</b>
</div>

)}



{/* BUTTONS */}

<div className="flex justify-center gap-4 mt-8">

<button
className="bg-gray-500 hover:bg-gray-600 text-white px-8 py-3 rounded-xl shadow"
onClick={()=>{
  localStorage.setItem("selectedSchema", selectedSchema)
  localStorage.setItem("selectedTables", JSON.stringify(selectedTables))
  navigate("/")
}}
>
← Back to Configuration
</button>

<button
className="bg-indigo-600 hover:bg-indigo-700 text-white px-10 py-3 rounded-xl text-lg shadow-lg transition transform hover:scale-105"
onClick={handleSave}
>
Start Migration
</button>

</div>


</div>

</div>

)

}

export default SourceMapper
