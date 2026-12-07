FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app:/app/backend \
    PORT=7860 \
    MPLCONFIGDIR=/tmp/matplotlib \
    YOLO_CONFIG_DIR=/tmp/Ultralytics

WORKDIR /app

# Install system dependencies required by OpenCV, FFmpeg H.264 transcoding, and ReportLab
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    libgl1 \
    libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

# Install CPU-only PyTorch wheels first to keep image size compact and builds fast
RUN pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu \
    torch torchvision

COPY ml/requirements.txt /app/ml/requirements.txt
COPY backend/requirements.txt /app/backend/requirements.txt
RUN pip install --no-cache-dir -r /app/backend/requirements.txt

COPY backend /app/backend
COPY ml /app/ml

# Ensure runtime directories are writable (compatible with non-root UID 1000 on HF Spaces)
RUN mkdir -p /app/storage/media /app/backend/staticfiles /app/ml/outputs && \
    chmod -R 777 /app/storage /app/backend /app/ml/outputs

EXPOSE 7860

CMD ["sh", "-c", "python backend/manage.py migrate --noinput && python backend/manage.py collectstatic --noinput && python backend/manage.py seed_demo && exec gunicorn --chdir backend roadsentinel_backend.wsgi:application --bind 0.0.0.0:${PORT:-7860} --workers 1 --timeout 180"]
