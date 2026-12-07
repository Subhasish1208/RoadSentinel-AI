import os
import redis
from rest_framework import views, permissions
from rest_framework.response import Response
from django.db import connection
from django.conf import settings
from roadsentinel_backend.celery import app as celery_app


class HealthCheckView(views.APIView):
    permission_classes = [permissions.AllowAny]

    def get(self, request):
        health_status = {
            "api": "ok",
            "database": "unknown",
            "redis": "unavailable",
            "worker": "unavailable",
            "ml_pipeline": "ok",
            "detector": "YOLO26"
        }

        # Check DB
        try:
            with connection.cursor() as cursor:
                cursor.execute("SELECT 1")
            health_status["database"] = "ok"
        except Exception as e:
            health_status["database"] = f"error: {str(e)}"

        # Check Redis with 1s timeout
        redis_url = getattr(settings, "REDIS_URL", None) or getattr(settings, "CELERY_BROKER_URL", "redis://localhost:6379/0")
        try:
            client = redis.Redis.from_url(
                redis_url,
                socket_connect_timeout=1.0,
                socket_timeout=1.0,
            )
            if client.ping():
                health_status["redis"] = "ok"
        except Exception:
            health_status["redis"] = "unavailable"

        # Check Celery worker (or eager mode)
        if getattr(settings, "CELERY_TASK_ALWAYS_EAGER", False):
            health_status["worker"] = "eager_mode"
        else:
            try:
                inspector = celery_app.control.inspect(timeout=1.0)
                ping_res = inspector.ping() if inspector else None
                health_status["worker"] = "ok" if ping_res else "unavailable"
            except Exception:
                health_status["worker"] = "unavailable"

        # Check Model file availability
        yolo_path = getattr(settings, "YOLO26_MODEL_PATH", "")
        if not yolo_path or not os.path.exists(yolo_path):
            health_status["ml_pipeline"] = "warning: yolo26s.pt model file missing"

        return Response(health_status)
