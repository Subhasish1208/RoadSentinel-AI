import os
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT_DIR / "backend"

for path_entry in (str(BACKEND_DIR), str(ROOT_DIR)):
    if path_entry not in sys.path:
        sys.path.insert(0, path_entry)

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "roadsentinel_backend.settings")

from roadsentinel_backend.wsgi import application

# Expose both `application` and `app` for Vercel Python WSGI detection.
app = application
