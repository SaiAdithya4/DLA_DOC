from src.connections import sap_sapsqlserver_connection
from src.data_extraction import query_execution
from src.custom_logger import get_logger
from src.parse_config import parse_config
logger = get_logger()


def source_metadata(sourc_platform, config_path):
    """
    Retrieves metadata for source tables including primary key columns.

    Parameters
    ----------
    sourc_platform : str
        Source platform type (e.g., sapsqlserver)
    config_path : str
        Path to configuration file

    Returns
    -------
    DataFrame / Generator
        Metadata containing schema, table name, and primary key columns
    """

    try:
        if sourc_platform == "sapsqlserver":

            # Establish connection to SAP SQL Server
            connection = sap_sapsqlserver_connection(config_path)
            source_database = parse_config(config_path)["sapsqlserver"]["database"]

            # Query to extract primary key metadata
            query = """
            SELECT 
                tc.TABLE_SCHEMA,
                tc.TABLE_NAME,
                STUFF((
                        SELECT ', ' + kcu.COLUMN_NAME
                        FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE kcu
                        WHERE 
                            kcu.CONSTRAINT_NAME = tc.CONSTRAINT_NAME
                            AND kcu.TABLE_SCHEMA = tc.TABLE_SCHEMA
                            AND kcu.TABLE_NAME = tc.TABLE_NAME
                        ORDER BY kcu.ORDINAL_POSITION
                        FOR XML PATH(''), TYPE
                    ).value('.', 'NVARCHAR(MAX)'), 1, 2, '') AS PRIMARY_KEY_COLUMNS
            FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
            WHERE 
                tc.CONSTRAINT_TYPE = 'PRIMARY KEY'

                -- Remove generated tables
                AND tc.TABLE_NAME NOT LIKE '/%'

                -- Remove technical SAP tables
                AND tc.TABLE_NAME NOT LIKE 'RS%'
                AND tc.TABLE_NAME NOT LIKE 'TBT%'
                AND tc.TABLE_NAME NOT LIKE 'TMP%'

                -- Focus on business modules
                AND (
                    tc.TABLE_NAME LIKE 'BK%'
                    OR tc.TABLE_NAME LIKE 'VB%'
                    OR tc.TABLE_NAME LIKE 'MA%'
                    OR tc.TABLE_NAME LIKE 'MK%'
                    OR tc.TABLE_NAME LIKE 'MS%'
                    OR tc.TABLE_NAME LIKE 'CO%'
                    OR tc.TABLE_NAME LIKE 'PA%'
                )

            GROUP BY 
                tc.TABLE_SCHEMA,
                tc.TABLE_NAME,
                tc.CONSTRAINT_NAME
            ORDER BY 
                tc.TABLE_SCHEMA,
                tc.TABLE_NAME;
            """

            # Execute query and retrieve metadata
            df = query_execution(connection, "sapsqlserver", query)

            df.insert(0, "DB_NAME", source_database)

            # Close database connection
            connection.close()

            return df

        # Return None for unsupported platforms
        return None

    except Exception as e:
        logger.info(f"Error retrieving source metadata: {str(e)}")
        raise Exception(f"Error retrieving source metadata: {str(e)}")
