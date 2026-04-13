from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
import os
import pandas as pd
from typing import Dict, List
import threading

from src.parse_config import save_config
from src.source_metadata import source_metadata
from src.Full_load import full_load
from src.custom_logger import get_log_file_path, start_new_log_file
from src.pipeline_state import (
    append_log,
    get_pipeline_snapshot,
    reset_pipeline_state,
    set_current_log_file,
    set_progress,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse


# 🔥 GLOBAL PIPELINE STATE
app = FastAPI(title="Ingestion Pipeline API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Directories
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
CONFIG_DIR = os.path.join(BASE_DIR, "config")
METADATA_DIR = os.path.join(BASE_DIR, "metadata")

os.makedirs(CONFIG_DIR, exist_ok=True)
os.makedirs(METADATA_DIR, exist_ok=True)


# =========================
# Models
# =========================

class Credentials(BaseModel):
    source: str
    cloud: str
    target: str
    data: Dict[str, Dict[str, str]]


class ExtractionRequest(BaseModel):
    source: str
    cloud: str
    target: str
    metadata_filename: str


class TableSelection(BaseModel):
    source: str
    database: str
    schema_name: str
    table: str
    primary_key: str


class MetadataSelection(BaseModel):
    source: str
    selections: List[TableSelection]


# =========================
# Helper: Background Job
# =========================

def build_initial_table_status(metadata_path: str):
    metadata = pd.read_csv(metadata_path)
    statuses = []

    for _, row in metadata.iterrows():
        schema = str(row["SCHEMA"]).strip()
        table = str(row["TABLE"]).strip()
        statuses.append({
            "table": f"{schema}.{table}",
            "status": "pending"
        })

    return statuses


def get_latest_pipeline_log_path():
    log_dir = os.path.join(BASE_DIR, "logs")

    if not os.path.exists(log_dir):
        return None

    files = sorted(
        [f for f in os.listdir(log_dir) if f.endswith(".log")],
        key=lambda x: os.path.getmtime(os.path.join(log_dir, x)),
        reverse=True
    )

    if not files:
        return None

    return os.path.join(log_dir, files[0])


def run_pipeline(source, cloud, target):
    try:
        active_log_file = get_log_file_path() or get_latest_pipeline_log_path()
        set_current_log_file(active_log_file)
        append_log("Pipeline started...")

        full_load(source, cloud, target)

        snapshot = get_pipeline_snapshot()
        failed_tables = [
            item for item in snapshot.get("table_status", [])
            if "failed" in str(item.get("status", "")).lower()
        ]

        if failed_tables:
            failed_table_names = [item.get("table", "Unknown") for item in failed_tables]
            failed_names_str = ", ".join(failed_table_names)
            append_log(f"PIPELINE FINISHED WITH ERRORS: {len(failed_tables)} table(s) failed -> [{failed_names_str}]")
        else:
            append_log("Pipeline completed successfully.")
            set_progress(100)

    except Exception as e:
        append_log(f"Error: {str(e)}")


# =========================
# APIs
# =========================

@app.post("/save-credentials")
async def api_save_credentials(creds: Credentials):
    try:
        config_path = save_config(
            creds.source,
            creds.cloud,
            creds.target,
            creds.data
        )
        return {"message": "Credentials saved successfully", "config_path": config_path}

    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/fetch-metadata")
async def api_fetch_metadata(source: str, cloud: str, target: str):
    try:
        config_filename = f"{source}_{cloud}_{target}.cfg"
        config_path = os.path.join(CONFIG_DIR, config_filename)

        if not os.path.exists(config_path):
            raise HTTPException(
                status_code=404,
                detail="Configuration not found. Please save credentials first."
            )

        df = source_metadata(source, config_path)

        if df is not None:
            return df.to_dict(orient="records")
        else:
            raise HTTPException(
                status_code=400,
                detail=f"Metadata retrieval failed for source {source}"
            )

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/save-metadata")
async def api_save_metadata(metadata: MetadataSelection):
    try:
        filename = f"{metadata.source.lower()}_metadata.csv"
        filepath = os.path.join(METADATA_DIR, filename)

        data = [sel.model_dump() for sel in metadata.selections]
        df = pd.DataFrame(data)

        if df.empty:
            raise HTTPException(
                status_code=400,
                detail="Please select at least one table before saving metadata."
            )

        required_columns = ["database", "schema_name", "table"]
        missing_values = df[required_columns].isna() | df[required_columns].astype(str).apply(
            lambda col: col.str.strip().isin(["", "nan", "None"])
        )

        if missing_values.any(axis=None):
            raise HTTPException(
                status_code=400,
                detail="Metadata is missing database, schema, or table. Fetch metadata again before starting migration."
            )

        df = df.rename(columns={
            "source": "SOURCE",
            "database": "DATABASE",
            "schema_name": "SCHEMA",
            "table": "TABLE",
            "primary_key": "PRIMARY_KEY"
        })

        df["SOURCE"] = df["SOURCE"].str.upper()

        df.to_csv(filepath, index=False)

        return {"message": f"Metadata saved successfully to {filename}"}

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/start-extraction")
async def api_start_extraction(req: ExtractionRequest):
    try:
        config_filename = f"{req.source}_{req.cloud}_{req.target}.cfg"
        config_path = os.path.join(CONFIG_DIR, config_filename)

        if not os.path.exists(config_path):
            raise HTTPException(status_code=404, detail="Configuration not found.")

        metadata_path = os.path.join(METADATA_DIR, req.metadata_filename)
        if not os.path.exists(metadata_path):
            raise HTTPException(
                status_code=404,
                detail=f"Metadata file {req.metadata_filename} not found"
            )

        if req.source != "sapsqlserver":
            raise HTTPException(
                status_code=400,
                detail=f"Source {req.source} not supported"
            )

        active_log_file = start_new_log_file()
        table_status = build_initial_table_status(metadata_path)
        reset_pipeline_state(
            log_file=active_log_file,
            table_status=table_status
        )

        thread = threading.Thread(
            target=run_pipeline,
            args=(req.source, req.cloud, req.target)
        )
        thread.start()

        return {"message": "Pipeline started"}

    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/migration-status")
def migration_status():

    snapshot = get_pipeline_snapshot()

    return {
        "progress": snapshot.get("progress", 0),
        "table_status": snapshot.get("table_status", []),
        "logs": snapshot.get("logs", []),
        "log_file": snapshot.get("current_log_file")
    }

@app.get("/download-logs")
def download_logs():
    snapshot = get_pipeline_snapshot()
    log_path = snapshot.get("current_log_file") or get_latest_pipeline_log_path()

    if not log_path or not os.path.exists(log_path):
        raise HTTPException(status_code=404, detail="Log file not found")

    return FileResponse(log_path, filename=os.path.basename(log_path))


# =========================
# Run Server
# =========================

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
