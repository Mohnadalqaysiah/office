"""Wait until PostgreSQL accepts connections (used by the container entrypoint)."""
import sys
import time

from sqlalchemy import create_engine, text

from .config import settings

for i in range(60):
    try:
        with create_engine(settings.database_url_owner).connect() as c:
            c.execute(text("SELECT 1"))
        print("database ready")
        sys.exit(0)
    except Exception as e:
        print(f"waiting for database ({i + 1}/60): {type(e).__name__}")
        time.sleep(2)
sys.exit(1)
