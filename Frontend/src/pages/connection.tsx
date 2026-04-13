import { useEffect, useMemo, useRef, useState } from "react"
import type { KeyboardEvent } from "react"
import { useNavigate } from "react-router-dom"
import { FaEye, FaEyeSlash } from "react-icons/fa"
import RegionCombobox from "../components/RegionCombobox"
import { cloudRegions } from "../data/cloudRegions"

type ConfigMap = Record<string, Record<string, string>>
type FormValues = Record<string, string>

const getSavedFormValues = (key: string): FormValues => {
  const savedValue = localStorage.getItem(key)

  if (!savedValue) {
    return {}
  }

  try {
    return JSON.parse(savedValue) as FormValues
  } catch {
    return {}
  }
}

const Connection = () => {

  const navigate = useNavigate()
  const fieldRefs = useRef<Record<string, HTMLElement | null>>({})

  const [sourceConfig,setSourceConfig] = useState<ConfigMap>({})
  const [cloudConfig,setCloudConfig] = useState<ConfigMap>({})
  const [targetConfig,setTargetConfig] = useState<ConfigMap>({})

  const [selectedSource,setSelectedSource] = useState("")
  const [selectedCloud,setSelectedCloud] = useState("")
  const [selectedTarget,setSelectedTarget] = useState("")

  const [sourceData,setSourceData] = useState<FormValues>(() => getSavedFormValues("sourceData"))
  const [cloudData,setCloudData] = useState<FormValues>(() => getSavedFormValues("cloudData"))
  const [targetData,setTargetData] = useState<FormValues>(() => getSavedFormValues("targetData"))

  const [showField,setShowField] = useState<{[key:string]:boolean}>({})

  const [showMapperButton,setShowMapperButton] = useState(false)
  const [toast,setToast] = useState("")

  const sourceFields = useMemo(
    () => selectedSource ? Object.keys(sourceConfig[selectedSource] || {}) : [],
    [selectedSource, sourceConfig]
  )

  const cloudFields = useMemo(
    () => selectedCloud ? Object.keys(cloudConfig[selectedCloud] || {}) : [],
    [selectedCloud, cloudConfig]
  )

  const targetFields = useMemo(
    () => selectedTarget
      ? Object.keys(targetConfig[selectedTarget] || {}).filter((field) => {
          if (field === "managed_location" && selectedCloud !== "AZURE") {
            return false
          }
          return true
        })
      : [],
    [selectedCloud, selectedTarget, targetConfig]
  )

  const fieldOrder = useMemo(
    () => [
      ...sourceFields.map((field) => `source-${field}`),
      ...cloudFields.map((field) => `cloud-${field}`),
      ...targetFields.map((field) => `target-${field}`),
    ],
    [sourceFields, cloudFields, targetFields]
  )

  const focusRelativeField = (currentFieldId: string, direction: 1 | -1) => {
    const currentIndex = fieldOrder.indexOf(currentFieldId)
    const nextFieldId = fieldOrder[currentIndex + direction]

    if (nextFieldId) {
      fieldRefs.current[nextFieldId]?.focus()
    }
  }

  const handleFieldKeyDown = (
    event: KeyboardEvent<HTMLInputElement>,
    currentFieldId: string
  ) => {
    if (event.key === "ArrowDown" || event.key === "Enter") {
      event.preventDefault()
      focusRelativeField(currentFieldId, 1)
    }

    if (event.key === "ArrowUp") {
      event.preventDefault()
      focusRelativeField(currentFieldId, -1)
    }
  }


  useEffect(()=>{

    fetch("/configuration/source.json")
    .then(res=>res.json())
    .then(data=>{
      setSourceConfig(data)
      setSelectedSource(Object.keys(data)[0])
    })

    fetch("/configuration/cloud.json")
    .then(res=>res.json())
    .then(data=>{
      setCloudConfig(data)
      setSelectedCloud(Object.keys(data)[0])
    })

    fetch("/configuration/target.json")
    .then(res=>res.json())
    .then(data=>{
      setTargetConfig(data)
      setSelectedTarget(Object.keys(data)[0])
    })
  },[])


  const handleChange = (type:string,field:string,value:string)=>{

  if(type==="source"){
    const updated = {...sourceData,[field]:value}
    setSourceData(updated)
    localStorage.setItem("sourceData", JSON.stringify(updated))
  }

  if(type==="cloud"){
    const updated = {...cloudData,[field]:value}
    setCloudData(updated)
    localStorage.setItem("cloudData", JSON.stringify(updated))
  }

  if(type==="target"){
    const updated = {...targetData,[field]:value}
    setTargetData(updated)
    localStorage.setItem("targetData", JSON.stringify(updated))
  }

}
  const isSensitiveField = (field:string) => {

    const sensitiveKeywords = ["password","secret","token","key"]

    return sensitiveKeywords.some(k =>
      field.toLowerCase().includes(k)
    )

  }


  const handleSaveConfiguration = async () => {

    const sourceDataFormatted = {
      [selectedSource.toLowerCase()]: sourceData
    }

    const payload = {
      source: selectedSource.toLowerCase(),
      cloud: selectedCloud.toLowerCase(),
      target: selectedTarget.toLowerCase(),
      data: {
        ...sourceDataFormatted,
        [selectedCloud.toLowerCase()]: cloudData,
        [selectedTarget.toLowerCase()]: targetData
      }
    }

    try {
      const response = await fetch("http://localhost:8000/save-credentials", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
      })

      const res = await response.json()

      if (response.ok) {
        setToast("Configuration saved successfully!")
        setShowMapperButton(true)
        
        // Save these in localStorage or state to pass to SourceMapper
        localStorage.setItem("selectedSource", selectedSource.toLowerCase())
        localStorage.setItem("selectedCloud", selectedCloud.toLowerCase())
        localStorage.setItem("selectedTarget", selectedTarget.toLowerCase())

        setTimeout(() => {
          setToast("")
        }, 3000)
      } else {
        setToast(`Error: ${res.detail || "Failed to save configuration"}`)
        setTimeout(() => {
          setToast("")
        }, 3000)
      }
    } catch {
      setToast("Network error. Is the backend running?")
      setTimeout(() => {
        setToast("")
      }, 3000)
    }

  }


  return (

    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 p-10">

      {/* TOAST MESSAGE */}

      {toast && (

        <div className="fixed top-5 right-5 bg-green-600 text-white px-6 py-3 rounded-lg shadow-lg animate-slideIn">
          {toast}
        </div>

      )}

      {/* TITLE */}

      <h1 className="text-4xl font-bold text-center mb-12 text-gray-800">
        Data Migration Configuration
      </h1>


      {/* CARDS */}

      <div className="grid grid-cols-3 gap-8 max-w-6xl mx-auto">

        {/* SOURCE */}

        <div className="bg-white p-6 rounded-2xl shadow-lg">

          <h2 className="text-xl font-semibold mb-4 text-blue-600">
            Source
          </h2>

          <select
          className="input"
          value={selectedSource}
          onChange={(e)=>setSelectedSource(e.target.value)}
          >

          {Object.keys(sourceConfig).map((key)=>(
            <option key={key}>{key}</option>
          ))}

          </select>

          {sourceFields.map((field)=>(
           <div key={field} className="relative">

<input
ref={(element) => {
  fieldRefs.current[`source-${field}`] = element
}}
className="input pr-10"
placeholder={field}
value={sourceData[field] || ""}
type={isSensitiveField(field) && !showField[`source-${field}`] ? "password" : "text"}
onChange={(e)=>handleChange("source",field,e.target.value)}
onKeyDown={(e)=>handleFieldKeyDown(e, `source-${field}`)}
/>

{isSensitiveField(field) && (
<span
onClick={()=>setShowField({
...showField,
[`source-${field}`]: !showField[`source-${field}`]
})}
className="absolute right-3 top-3 cursor-pointer"
>
{showField[`source-${field}`] ? <FaEyeSlash /> : <FaEye />}
</span>
)}

</div>
          ))}

        </div>


        {/* CLOUD */}

        <div className="bg-white p-6 rounded-2xl shadow-lg">

          <h2 className="text-xl font-semibold mb-4 text-green-600">
            Cloud
          </h2>

          <select
          className="input"
          value={selectedCloud}
          onChange={(e)=>setSelectedCloud(e.target.value)}
          >

          {Object.keys(cloudConfig).map((key)=>(
            <option key={key}>{key}</option>
          ))}

          </select>

          {cloudFields.map((field)=>(
            <div key={field} className="relative">

{field === "aws_region" ? (
<RegionCombobox
ref={(element) => {
  fieldRefs.current[`cloud-${field}`] = element
}}
placeholder={field}
value={cloudData[field] || ""}
options={cloudRegions[selectedCloud] || []}
onChange={(value)=>handleChange("cloud",field,value)}
onFormKeyDown={(e)=>handleFieldKeyDown(e, `cloud-${field}`)}
/>
) : (
<input
ref={(element) => {
  fieldRefs.current[`cloud-${field}`] = element
}}
className="input pr-10"
placeholder={field}
value={cloudData[field] || ""}
type={isSensitiveField(field) && !showField[`cloud-${field}`] ? "password" : "text"}
onChange={(e)=>handleChange("cloud",field,e.target.value)}
onKeyDown={(e)=>handleFieldKeyDown(e, `cloud-${field}`)}
/>
)}

{field !== "aws_region" && isSensitiveField(field) && (
<span
onClick={()=>setShowField({
...showField,
[`cloud-${field}`]: !showField[`cloud-${field}`]
})}
className="absolute right-3 top-3 cursor-pointer"
>
{showField[`cloud-${field}`] ? <FaEyeSlash /> : <FaEye />}</span>
)}

</div>
          ))}

        </div>


        {/* TARGET */}

        <div className="bg-white p-6 rounded-2xl shadow-lg">

          <h2 className="text-xl font-semibold mb-4 text-purple-600">
            Target
          </h2>

          <select
          className="input"
          value={selectedTarget}
          onChange={(e)=>setSelectedTarget(e.target.value)}
          >

          {Object.keys(targetConfig).map((key)=>(
            <option key={key}>{key}</option>
          ))}

          </select>

           {targetFields.map((field)=>(
            <div key={field} className="relative">

<input
ref={(element) => {
  fieldRefs.current[`target-${field}`] = element
}}
className="input pr-10"
placeholder={field}
value={targetData[field] || ""}
type={isSensitiveField(field) && !showField[`target-${field}`] ? "password" : "text"}
onChange={(e)=>handleChange("target",field,e.target.value)}
onKeyDown={(e)=>handleFieldKeyDown(e, `target-${field}`)}
/>

{isSensitiveField(field) && (
<span
onClick={()=>setShowField({
...showField,
[`target-${field}`]: !showField[`target-${field}`]
})}
className="absolute right-3 top-3 cursor-pointer"
>
{showField[`target-${field}`] ? <FaEyeSlash /> : <FaEye />}</span>
)}

</div>
          ))}

        </div>

      </div>


      {/* BUTTONS */}

      <div className="mt-12 text-center space-x-4">

        <button
        onClick={handleSaveConfiguration}
        className="bg-indigo-600 hover:bg-indigo-700 text-white px-10 py-3 rounded-xl text-lg shadow-lg"
        >
          Save Configuration
        </button>

        {showMapperButton && (

        <button
        onClick={()=>navigate("/mapper")}
        className="bg-green-600 hover:bg-green-700 text-white px-10 py-3 rounded-xl text-lg shadow-lg"
        >
          Go To Source Mapper
        </button>

        )}

      </div>

    </div>

  )

}

export default Connection
