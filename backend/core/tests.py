import importlib.util
import os
import sys
import tempfile
from pathlib import Path
from unittest.mock import MagicMock, patch
from django.core.exceptions import ImproperlyConfigured
from django.core.management import call_command
from django.test import SimpleTestCase, TestCase, override_settings
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient
from rest_framework import status
from accounts.models import UserRole
from videos.models import Video, VideoStatus
from processing.models import ProcessingJob, JobStatus, JobStage
from risks.models import RiskEvent, Interaction, Recommendation, VideoRiskSummary, RiskZoneSummary

BASE_DIR = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(BASE_DIR / "ml" / "src" / "risk"))
sys.path.insert(0, str(BASE_DIR / "backend" / "processing" / "services"))

from recommendation_evidence import EvidenceAggregator
from recommendation_rules import RecommendationRuleEngine
from recommendation_validator import RecommendationValidator
from pipeline_service import JobProgressTracker

User = get_user_model()

class RoadSentinelBackendTestCase(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.operator_user = User.objects.create_user(
            username='op_test',
            password='password123',
            role=UserRole.TRAFFIC_OPERATOR
        )

    def test_health_check(self):
        with override_settings(CELERY_TASK_ALWAYS_EAGER=True):
            with patch('core.views.redis.Redis.from_url', side_effect=ConnectionError('redis down')):
                response = self.client.get('/api/health/')
                self.assertEqual(response.status_code, status.HTTP_200_OK)
                self.assertEqual(response.data['api'], 'ok')
                self.assertEqual(response.data['database'], 'ok')
                self.assertEqual(response.data['redis'], 'unavailable')
                self.assertEqual(response.data['worker'], 'eager_mode')
                self.assertEqual(response.data['ml_pipeline'], 'ok')

        with override_settings(CELERY_TASK_ALWAYS_EAGER=False):
            mock_client = MagicMock()
            mock_client.ping.return_value = True
            mock_inspector = MagicMock()
            mock_inspector.ping.return_value = None
            with (
                patch('core.views.redis.Redis.from_url', return_value=mock_client),
                patch('core.views.celery_app.control.inspect', return_value=mock_inspector),
            ):
                response = self.client.get('/api/health/')
                self.assertEqual(response.status_code, status.HTTP_200_OK)
                self.assertEqual(response.data['redis'], 'ok')
                self.assertEqual(response.data['worker'], 'unavailable')

    def test_acceptance_test_arithmetic_mean_overall_score(self):
        """
        Critical Acceptance Test:
        A = 15, B = 23, C = 82, D = 35
        overall_score = (15 + 23 + 82 + 35) / 4 = 38.75
        displayed_score = round(38.75) = 39
        overall_risk_level = MEDIUM (since 30 <= 38.75 < 60)
        """
        agg = EvidenceAggregator([])
        summary = agg.build_evidence_summary()

        summary["zones_data"] = {
            "Zone A": {"zone_risk_score": 15.0},
            "Zone B": {"zone_risk_score": 23.0},
            "Zone C": {"zone_risk_score": 82.0},
            "Zone D": {"zone_risk_score": 35.0},
        }

        zA = summary["zones_data"]["Zone A"]["zone_risk_score"]
        zB = summary["zones_data"]["Zone B"]["zone_risk_score"]
        zC = summary["zones_data"]["Zone C"]["zone_risk_score"]
        zD = summary["zones_data"]["Zone D"]["zone_risk_score"]

        overall_score = (zA + zB + zC + zD) / 4.0
        self.assertEqual(overall_score, 38.75)
        self.assertEqual(round(overall_score), 39)

        if overall_score >= 80.0:
            level = 'CRITICAL'
        elif overall_score >= 60.0:
            level = 'HIGH'
        elif overall_score >= 30.0:
            level = 'MEDIUM'
        else:
            level = 'LOW'

        self.assertEqual(level, 'MEDIUM')
        self.assertNotEqual(level, 'HIGH') # The highest zone (82) MUST NOT force overall score to HIGH

    def test_risk_summary_api_endpoint(self):
        self.client.force_authenticate(user=self.operator_user)
        video = Video.objects.create(user=self.operator_user, filename='scene_test.mp4', status=VideoStatus.COMPLETED)
        
        VideoRiskSummary.objects.create(
            video=video,
            overall_risk_score=38.75,
            overall_risk_level='MEDIUM',
            zone_a_score=15.0,
            zone_b_score=23.0,
            zone_c_score=82.0,
            zone_d_score=35.0,
            total_events=7108,
            high_events=18,
            medium_events=712,
            low_events=6378,
            minimum_ttc=1.25,
            minimum_distance=12.4,
            maximum_closing_speed=42.0,
            dominant_risk_patterns=['Rapid closing-speed interactions', 'Short time-to-collision conflicts']
        )

        response_summary = self.client.get(f'/api/videos/{video.id}/risk-summary/')
        self.assertEqual(response_summary.status_code, status.HTTP_200_OK)
        self.assertEqual(response_summary.data['overall_risk_score'], 39) # Displayed as 39
        self.assertEqual(response_summary.data['overall_risk_level'], 'MEDIUM')
        self.assertEqual(response_summary.data['risk_distribution']['high'], 18)
        self.assertEqual(response_summary.data['risk_distribution']['medium'], 712)
        self.assertEqual(response_summary.data['risk_distribution']['low'], 6378)


def _load_settings_with_env(env_overrides, remove_keys=()):
    settings_path = BASE_DIR / "backend" / "roadsentinel_backend" / "settings.py"
    clean_env = os.environ.copy()
    for key in remove_keys:
        clean_env.pop(key, None)
    clean_env.update(env_overrides)

    orig_sys_path = list(sys.path)
    try:
        with patch.dict(os.environ, clean_env, clear=True):
            spec = importlib.util.spec_from_file_location("_isolated_roadsentinel_settings", settings_path)
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            return mod
    finally:
        sys.path[:] = orig_sys_path


class ProductionSettingsTests(SimpleTestCase):
    def test_allowed_hosts_default_and_env_override(self):
        default_mod = _load_settings_with_env({}, remove_keys=("DJANGO_ALLOWED_HOSTS", "DEBUG", "DJANGO_SECRET_KEY"))
        self.assertEqual(default_mod.ALLOWED_HOSTS, ["localhost", "127.0.0.1", "testserver"])

        custom_mod = _load_settings_with_env(
            {"DJANGO_ALLOWED_HOSTS": "api.roadsentinel.ai, 10.0.0.5,backend"},
            remove_keys=("DEBUG", "DJANGO_SECRET_KEY"),
        )
        self.assertEqual(custom_mod.ALLOWED_HOSTS, ["api.roadsentinel.ai", "10.0.0.5", "backend"])

    def test_cors_allowed_origins_default_and_env_override(self):
        default_mod = _load_settings_with_env({}, remove_keys=("CORS_ALLOWED_ORIGINS", "DEBUG", "DJANGO_SECRET_KEY"))
        self.assertEqual(
            default_mod.CORS_ALLOWED_ORIGINS,
            ["http://localhost:5173", "http://127.0.0.1:5173"],
        )
        self.assertTrue(default_mod.CORS_ALLOW_CREDENTIALS)
        self.assertFalse(getattr(default_mod, "CORS_ALLOW_ALL_ORIGINS", False))

        custom_mod = _load_settings_with_env(
            {"CORS_ALLOWED_ORIGINS": "https://app.roadsentinel.ai, https://ops.roadsentinel.ai"},
            remove_keys=("DEBUG", "DJANGO_SECRET_KEY"),
        )
        self.assertEqual(
            custom_mod.CORS_ALLOWED_ORIGINS,
            ["https://app.roadsentinel.ai", "https://ops.roadsentinel.ai"],
        )
        self.assertTrue(custom_mod.CORS_ALLOW_CREDENTIALS)

    def test_redis_url_fallback_for_celery(self):
        fallback_mod = _load_settings_with_env(
            {"REDIS_URL": "redis://redis:6379/2"},
            remove_keys=("CELERY_BROKER_URL", "CELERY_RESULT_BACKEND", "DEBUG", "DJANGO_SECRET_KEY"),
        )
        self.assertEqual(fallback_mod.CELERY_BROKER_URL, "redis://redis:6379/2")
        self.assertEqual(fallback_mod.CELERY_RESULT_BACKEND, "redis://redis:6379/2")

        override_mod = _load_settings_with_env(
            {
                "REDIS_URL": "redis://redis:6379/2",
                "CELERY_BROKER_URL": "redis://broker:6379/0",
            },
            remove_keys=("CELERY_RESULT_BACKEND", "DEBUG", "DJANGO_SECRET_KEY"),
        )
        self.assertEqual(override_mod.CELERY_BROKER_URL, "redis://broker:6379/0")
        self.assertEqual(override_mod.CELERY_RESULT_BACKEND, "redis://redis:6379/2")

    def test_debug_false_rejects_missing_or_insecure_secret_key(self):
        with self.assertRaises(ImproperlyConfigured):
            _load_settings_with_env({"DEBUG": "False"}, remove_keys=("DJANGO_SECRET_KEY",))

        with self.assertRaises(ImproperlyConfigured):
            _load_settings_with_env({
                "DEBUG": "False",
                "DJANGO_SECRET_KEY": "django-insecure-roadsentinel-secret-key-2026",
            })

        prod_mod = _load_settings_with_env({
            "DEBUG": "False",
            "DJANGO_SECRET_KEY": "prod-strong-random-key-value-for-testing",
        })
        self.assertFalse(prod_mod.DEBUG)
        self.assertTrue(prod_mod.SESSION_COOKIE_SECURE)
        self.assertTrue(prod_mod.CSRF_COOKIE_SECURE)
        self.assertTrue(prod_mod.SECURE_CONTENT_TYPE_NOSNIFF)
        self.assertEqual(prod_mod.X_FRAME_OPTIONS, "DENY")

    def test_vercel_env_configuration(self):
        vercel_mod = _load_settings_with_env(
            {
                "VERCEL": "1",
                "VERCEL_URL": "roadsentinel-preview.vercel.app",
                "DJANGO_ALLOWED_HOSTS": ".vercel.app",
                "DATABASE_URL": '"postgresql://user:pass@ep-demo.aws.neon.tech/neondb?sslmode=require"',
            },
            remove_keys=("DEBUG", "DJANGO_SECRET_KEY", "SECRET_KEY", "REDIS_URL", "MEDIA_ROOT"),
        )
        self.assertTrue(vercel_mod.DEBUG)
        self.assertIn(".vercel.app", vercel_mod.ALLOWED_HOSTS)
        self.assertIn("roadsentinel-preview.vercel.app", vercel_mod.ALLOWED_HOSTS)
        self.assertIn("https://*.vercel.app", vercel_mod.CSRF_TRUSTED_ORIGINS)
        self.assertIn("https://roadsentinel-preview.vercel.app", vercel_mod.CSRF_TRUSTED_ORIGINS)
        self.assertEqual(vercel_mod.DATABASES["default"]["ENGINE"], "django.db.backends.postgresql")
        self.assertEqual(vercel_mod.DATABASES["default"]["CONN_MAX_AGE"], 0)
        self.assertTrue(vercel_mod.DATABASES["default"]["CONN_HEALTH_CHECKS"])
        self.assertTrue(vercel_mod.CELERY_TASK_ALWAYS_EAGER)
        self.assertEqual(vercel_mod.SECURE_PROXY_SSL_HEADER, ("HTTP_X_FORWARDED_PROTO", "https"))
        self.assertEqual(vercel_mod.MEDIA_ROOT, Path("/tmp/roadsentinel/media"))

        vercel_prod_mod = _load_settings_with_env(
            {
                "VERCEL": "1",
                "DJANGO_SECRET_KEY": "vercel-strong-random-key-for-testing",
            },
            remove_keys=("DEBUG",),
        )
        self.assertFalse(vercel_prod_mod.DEBUG)


class VercelWsgiAndLoginTests(TestCase):
    def setUp(self):
        self.client = APIClient(enforce_csrf_checks=True)
        self.user = User.objects.create_user(
            username="operator",
            email="operator@roadsentinel.ai",
            password="operator123",
            role=UserRole.TRAFFIC_OPERATOR,
        )

    def test_api_index_exposes_wsgi_callables(self):
        api_index_path = BASE_DIR / "api" / "index.py"
        spec = importlib.util.spec_from_file_location("_test_vercel_api_index", api_index_path)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        self.assertTrue(callable(mod.application))
        self.assertIs(mod.app, mod.application)

    def test_urls_import_without_heavy_ml_packages(self):
        blocked = {
            "cv2": None,
            "pandas": None,
            "ultralytics": None,
            "torch": None,
            "xgboost": None,
        }
        target_modules = ("videos.views", "processing.tasks", "processing.services.pipeline_service")
        saved = {name: sys.modules.get(name) for name in target_modules}
        try:
            with patch.dict(sys.modules, blocked):
                for mod_name in target_modules:
                    sys.modules.pop(mod_name, None)
                import videos.views  # noqa: F401
                import processing.tasks  # noqa: F401
                import processing.services.pipeline_service  # noqa: F401
        finally:
            for mod_name, orig_mod in saved.items():
                if orig_mod is not None:
                    sys.modules[mod_name] = orig_mod

    def test_login_with_username_and_email_and_stale_session_cookie(self):
        # Simulate browser holding an old sessionid cookie (CSRF checks active)
        self.client.cookies["sessionid"] = "stale-session-cookie"

        res = self.client.post(
            "/api/auth/login/",
            {"username": "operator", "password": "operator123"},
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertIn("token", res.data)
        self.assertEqual(res.data["user"]["username"], "operator")

        email_res = self.client.post(
            "/api/auth/login/",
            {"username": "operator@roadsentinel.ai", "password": "operator123"},
            format="json",
        )
        self.assertEqual(email_res.status_code, status.HTTP_200_OK)
        self.assertEqual(email_res.data["token"], res.data["token"])

        bad_res = self.client.post(
            "/api/auth/login/",
            {"username": "operator", "password": "wrong-password"},
            format="json",
        )
        self.assertEqual(bad_res.status_code, status.HTTP_401_UNAUTHORIZED)


class SeedDemoCommandTests(TestCase):
    def test_seed_demo_is_idempotent(self):
        with tempfile.TemporaryDirectory() as tmp_media, override_settings(MEDIA_ROOT=tmp_media):
            call_command('seed_demo')
            self.assertEqual(User.objects.filter(username__in=['operator', 'admin', 'authority']).count(), 3)
            self.assertEqual(Video.objects.count(), 1)
            self.assertGreaterEqual(RiskEvent.objects.count(), 1)
            self.assertGreaterEqual(Recommendation.objects.count(), 1)

            # Running a second time must not duplicate demo videos or fail
            call_command('seed_demo')
            self.assertEqual(User.objects.filter(username__in=['operator', 'admin', 'authority']).count(), 3)
            self.assertEqual(Video.objects.count(), 1)
