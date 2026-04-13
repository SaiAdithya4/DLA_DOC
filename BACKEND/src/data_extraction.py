import pandas as pd
import os
import pyarrow as pa
import pyarrow.parquet as pq
from datetime import datetime
from src.custom_logger import get_logger

logger = get_logger()

import os


def query_execution(connection, source, query):
    """
    Executes a query on the specified source system.

    Flow:
    1. Validate source type
    2. Execute query using pandas
    3. Normalize datetime columns
    4. Return DataFrame
    """

    try:
        if source == "sapsqlserver":

            # Execute query and load into DataFrame
            df = pd.read_sql(
                query,
                connection,
                coerce_float=True
            )

            # Create a copy to avoid modifying original reference
            df = df.copy()

            # Normalize datetime precision to microseconds
            for col in df.columns:
                if str(df[col].dtype).startswith("datetime64"):
                    df[col] = df[col].astype("datetime64[us]")

            return df

        else:
            # Unsupported source handling
            logger.info(f"Unsupported source type: {source}")
            raise ValueError(f"Unsupported source type: {source}")

    except pd.errors.DatabaseError as e:
        # Database-level issues (query syntax, permissions, etc.)
        logger.info(f"Database error during query execution: {str(e)}")
        raise Exception(f"Database error during query execution: {str(e)}")

    except Exception as e:
        # General failure
        logger.info(f"Query execution failed: {str(e)}")
        raise Exception(f"Query execution failed: {str(e)}")


def extract_sapsqlserver_data(conn, local_folder_path, database, schema, table):
    """
    Extracts data from SQL Server and saves it as Parquet.

    Flow:
    1. Create local directory
    2. Execute SELECT query
    3. Apply schema fixes
    4. Write to Parquet
    5. Perform reconciliation check
    """

    logger.info(f"Starting extraction for {database}.{schema}.{table}")

    try:
        # Ensure local directory exists
        os.makedirs(local_folder_path, exist_ok=True)

        # Build query dynamically
        query = f"SELECT * FROM [{database}].[{schema}].[{table}]"

        # Fetch data
        df = query_execution(conn, "sapsqlserver", query)

        # Handle invalid characters in table name for file naming
        safe_table = table.replace("/", "_")

        # Generate timestamp-based file name
        timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        parquet_file = f"{safe_table}_{timestamp}.parquet"
        parquet_file_path = os.path.join(local_folder_path, parquet_file)

        # Log schema details
        logger.info("Schema retrieved")
        logger.info(df.dtypes)

        # 🔥 DYNAMIC SCHEMA FIX (CRITICAL FOR PARQUET COMPATIBILITY)
        for col in df.columns:
            dtype = str(df[col].dtype)

            # Convert time-like columns → STRING (prevents Arrow issues)
            if "time" in col.lower():
                df[col] = df[col].astype(str)

            # Keep date columns as-is
            elif "date" in col.lower():
                continue

            # Convert generic object columns → STRING
            elif dtype == "object":
                df[col] = df[col].astype(str)

        # Convert pandas DataFrame to Arrow Table
        table_arrow = pa.Table.from_pandas(
            df,
            preserve_index=False
        )

        # Write Parquet file with compression
        pq.write_table(
            table_arrow,
            parquet_file_path,
            compression="snappy"
        )

        # ---------- RECONCILIATION ----------
        # Read back Parquet to validate row count
        parquet_df = pq.read_table(parquet_file_path).to_pandas()

        source_count = len(df)
        parquet_count = len(parquet_df)

        logger.info(f"Source count: {source_count}")
        logger.info(f"Parquet count: {parquet_count}")

        # Validate counts match
        if source_count != parquet_count:
            raise Exception(
                f"Reconciliation failed: Source={source_count} Parquet={parquet_count}"
            )

        logger.info("Reconciliation Passed")
        logger.info(f"Parquet file created at {parquet_file_path}")
        logger.info(f"Extraction completed for {table}")

        return parquet_file_path

    except FileNotFoundError:
        # Invalid directory path
        logger.info(f"Invalid folder path: {local_folder_path}")
        raise FileNotFoundError(f"Invalid folder path: {local_folder_path}")

    except PermissionError as e:
        # File system permission issues
        logger.info(f"Permission error while writing file: {str(e)}")
        raise Exception(f"Permission error while writing file: {str(e)}")

    except pd.errors.DatabaseError as e:
        # SQL Server read issues
        logger.info(f"Database query failed: {str(e)}")
        raise Exception(f"Database query failed: {str(e)}")

    except pa.ArrowInvalid as e:
        # Arrow conversion issues
        logger.info(f"PyArrow conversion failed: {str(e)}")
        raise Exception(f"PyArrow conversion failed: {str(e)}")

    except Exception as e:
        # Catch-all for unexpected failures
        logger.info(f"Error during data extraction: {str(e)}")
        raise Exception(f"Error during data extraction: {str(e)}")