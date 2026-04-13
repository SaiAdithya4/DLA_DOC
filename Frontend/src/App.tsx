import { Routes, Route } from "react-router-dom"

import Connection from "./pages/connection"
import SourceMapper from "./pages/SourceMapper"
import MigrationProgress from "./pages/MigrationProgress"

function App() {

  return (

    <Routes>

      <Route path="/" element={<Connection />} />

      <Route path="/mapper" element={<SourceMapper />} />

      <Route path="/progress" element={<MigrationProgress />} />

    </Routes>

  )

}

export default App