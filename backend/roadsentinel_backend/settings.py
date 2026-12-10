import importlib.util
import os
import sys
from pathlib import Path
from urllib.parse import urlparse
from django.core.exceptions import ImproperlyConfigured

BASE_DIR = Path(__file__).resolve().parent.parent
PROJECT_ROOT = BASE_DIR.parent

# Add ML directory and backend directory to sys.path
sys.path.insert(0, str(PROJECT_ROOT))
sys.path.insert(0, str(PROJECT_ROOT / "ml"))
sys.path.insert(0, str(PROJECT_ROOT / "ml" / "src"))
sys.path.insert(0, str(PROJECT_ROOT / "ml" / "src" / "pipeline"))
sys.path.insert(0, str(PROJECT_ROOT / "ml" / "src" / "risk"))
sys.path.insert(0, str(BASE_DIR))


def _split_csv_env(name, default):
    raw = os.environ.get(name) or default
    return [item.strip() for item in raw.split(',') if item.strip()]


def _normalize_host(value):
    if not value:
        return ''
    host = value.strip()
    if '://' in host:
        host = urlparse(host).netloc or host
    return host.split('/')[0].strip()


_INSECURE_DEFAULT_SECRET_KEY = 'django-insecure-roadsentinel-secret-key-2026'
_IS_CLOUD_PROD = bool(os.environ.get('RENDER') or os.environ.get('SPACE_ID'))
_IS_VERCEL = bool(os.environ.get('VERCEL') or os.environ.get('VERCEL_ENV') or os.environ.get('VERCEL_URL'))
SECRET_KEY = (
    os.environ.get('DJANGO_SECRET_KEY', '').strip()
    or os.environ.get('SECRET_KEY', '').strip()
    or _INSECURE_DEFAULT_SECRET_KEY
)
_DEFAULT_DEBUG = 'False' if (_IS_CLOUD_PROD or (_IS_VERCEL and SECRET_KEY != _INSECURE_DEFAULT_SECRET_KEY)) else 'True'
DEBUG = os.environ.get('DEBUG', _DEFAULT_DEBUG).strip().lower() in ('1', 'true', 'yes')
if not DEBUG and SECRET_KEY == _INSECURE_DEFAULT_SECRET_KEY:
    raise ImproperlyConfigured(
        "DJANGO_SECRET_KEY must be set to a secure value when DEBUG is False."
    )

_DEFAULT_HOSTS = (
    'localhost,127.0.0.1,.hf.space,.onrender.com,.vercel.app,*'
    if _IS_CLOUD_PROD
    else 'localhost,127.0.0.1,.vercel.app' if _IS_VERCEL else 'localhost,127.0.0.1,testserver'
)
_HOSTS_RAW = os.environ.get('ALLOWED_HOSTS') or os.environ.get('DJANGO_ALLOWED_HOSTS') or _DEFAULT_HOSTS
ALLOWED_HOSTS = [item.strip() for item in _HOSTS_RAW.split(',') if item.strip()]
for _extra_host in (
    os.environ.get('RENDER_EXTERNAL_HOSTNAME'),
    os.environ.get('SPACE_HOST'),
    os.environ.get('VERCEL_URL'),
    os.environ.get('VERCEL_BRANCH_URL'),
    os.environ.get('VERCEL_PROJECT_PRODUCTION_URL'),
):
    _clean_host = _normalize_host(_extra_host)
    if _clean_host and _clean_host not in ALLOWED_HOSTS:
        ALLOWED_HOSTS.append(_clean_host)
if _IS_VERCEL and '.vercel.app' not in ALLOWED_HOSTS and '*' not in ALLOWED_HOSTS:
    ALLOWED_HOSTS.append('.vercel.app')

INSTALLED_APPS = [
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',
    
    # Third-party apps
    'rest_framework',
    'rest_framework.authtoken',
    'corsheaders',
    
    # RoadSentinel apps
    'accounts',
    'videos',
    'processing',
    'detections',
    'tracking',
    'trajectories',
    'risks',
    'reports',
    'dashboard',
    'core',
]

_HAS_WHITENOISE = importlib.util.find_spec('whitenoise') is not None

MIDDLEWARE = [
    'corsheaders.middleware.CorsMiddleware',
    'django.middleware.security.SecurityMiddleware',
    *(['whitenoise.middleware.WhiteNoiseMiddleware'] if _HAS_WHITENOISE else []),
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
]

ROOT_URLCONF = 'roadsentinel_backend.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [BASE_DIR / 'templates'],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.debug',
                'django.template.context_processors.request',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
            ],
        },
    },
]

WSGI_APPLICATION = 'roadsentinel_backend.wsgi.application'

# Database Configuration: DATABASE_URL -> USE_POSTGRES -> SQLite fallback
DATABASE_URL = os.environ.get('DATABASE_URL', '').strip().strip('"').strip("'")
DB_NAME = os.environ.get('DATABASE_NAME', 'roadsentinel_db')
DB_USER = os.environ.get('DATABASE_USER', 'roadsentinel_user')
DB_PASS = os.environ.get('DATABASE_PASSWORD', 'roadsentinel_pass')
DB_HOST = os.environ.get('DATABASE_HOST', 'localhost')
DB_PORT = os.environ.get('DATABASE_PORT', '5432')

USE_POSTGRES = os.environ.get('USE_POSTGRES', 'False') == 'True'
_DB_CONN_MAX_AGE = 0 if _IS_VERCEL else 600

if DATABASE_URL:
    try:
        import dj_database_url  # type: ignore

        _db_config = dj_database_url.parse(
            DATABASE_URL,
            conn_max_age=_DB_CONN_MAX_AGE,
            ssl_require=DATABASE_URL.startswith(('postgres://', 'postgresql://')),
        )
        _db_config['CONN_HEALTH_CHECKS'] = True
        DATABASES = {'default': _db_config}
    except ImportError:
        parsed = urlparse(DATABASE_URL)
        if parsed.scheme in ('postgres', 'postgresql'):
            DATABASES = {
                'default': {
                    'ENGINE': 'django.db.backends.postgresql',
                    'NAME': parsed.path.lstrip('/'),
                    'USER': parsed.username or '',
                    'PASSWORD': parsed.password or '',
                    'HOST': parsed.hostname or 'localhost',
                    'PORT': str(parsed.port or '5432'),
                    'CONN_MAX_AGE': _DB_CONN_MAX_AGE,
                    'CONN_HEALTH_CHECKS': True,
                    'OPTIONS': {'sslmode': 'require'},
                }
            }
        else:
            DATABASES = {
                'default': {
                    'ENGINE': 'django.db.backends.sqlite3',
                    'NAME': parsed.path or (BASE_DIR / 'db.sqlite3'),
                }
            }
elif USE_POSTGRES:
    DATABASES = {
        'default': {
            'ENGINE': 'django.db.backends.postgresql',
            'NAME': DB_NAME,
            'USER': DB_USER,
            'PASSWORD': DB_PASS,
            'HOST': DB_HOST,
            'PORT': DB_PORT,
        }
    }
else:
    DATABASES = {
        'default': {
            'ENGINE': 'django.db.backends.sqlite3',
            'NAME': BASE_DIR / 'db.sqlite3',
        }
    }

AUTH_USER_MODEL = 'accounts.User'

AUTH_PASSWORD_VALIDATORS = [
    {'NAME': 'django.contrib.auth.password_validation.UserAttributeSimilarityValidator'},
    {'NAME': 'django.contrib.auth.password_validation.MinimumLengthValidator'},
    {'NAME': 'django.contrib.auth.password_validation.CommonPasswordValidator'},
    {'NAME': 'django.contrib.auth.password_validation.NumericPasswordValidator'},
]

LANGUAGE_CODE = 'en-us'
TIME_ZONE = 'UTC'
USE_I18N = True
USE_TZ = True

STATIC_URL = '/static/'
STATIC_ROOT = BASE_DIR / 'staticfiles'
if _HAS_WHITENOISE:
    STORAGES = {
        'default': {
            'BACKEND': 'django.core.files.storage.FileSystemStorage',
        },
        'staticfiles': {
            'BACKEND': 'whitenoise.storage.CompressedStaticFilesStorage',
        },
    }
    if _IS_VERCEL:
        WHITENOISE_USE_FINDERS = True

MEDIA_URL = '/media/'
_MEDIA_ROOT_ENV = os.environ.get('MEDIA_ROOT', '').strip()
MEDIA_ROOT = (
    Path(_MEDIA_ROOT_ENV)
    if _MEDIA_ROOT_ENV
    else (Path('/tmp/roadsentinel/media') if _IS_VERCEL else (PROJECT_ROOT / 'storage' / 'media'))
)
SERVE_MEDIA = os.environ.get('SERVE_MEDIA', 'True').strip().lower() in ('1', 'true', 'yes')

DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'

REST_FRAMEWORK = {
    'DEFAULT_AUTHENTICATION_CLASSES': [
        'rest_framework.authentication.TokenAuthentication',
        'rest_framework.authentication.SessionAuthentication',
    ],
    'DEFAULT_PERMISSION_CLASSES': [
        'rest_framework.permissions.IsAuthenticated',
    ],
    'DEFAULT_PAGINATION_CLASS': 'rest_framework.pagination.PageNumberPagination',
    'PAGE_SIZE': 50,
}

_DEFAULT_CORS = (
    'https://roadsentinel-subhasish.vercel.app,http://localhost:5173,http://127.0.0.1:5173'
    if (_IS_CLOUD_PROD or _IS_VERCEL)
    else 'http://localhost:5173,http://127.0.0.1:5173'
)
CORS_ALLOWED_ORIGINS = _split_csv_env('CORS_ALLOWED_ORIGINS', _DEFAULT_CORS)
CORS_ALLOW_CREDENTIALS = True

_DEFAULT_CSRF = (
    'https://roadsentinel-subhasish.vercel.app,https://*.vercel.app,http://localhost:5173,http://127.0.0.1:5173,https://*.hf.space,https://*.onrender.com'
    if (_IS_CLOUD_PROD or _IS_VERCEL)
    else 'https://roadsentinel-subhasish.vercel.app,http://localhost:5173,http://127.0.0.1:5173'
)
CSRF_TRUSTED_ORIGINS = _split_csv_env('CSRF_TRUSTED_ORIGINS', _DEFAULT_CSRF)
for _vercel_host_env in ('VERCEL_URL', 'VERCEL_BRANCH_URL', 'VERCEL_PROJECT_PRODUCTION_URL'):
    _clean_vercel_host = _normalize_host(os.environ.get(_vercel_host_env))
    if _clean_vercel_host:
        _vercel_origin = f'https://{_clean_vercel_host}'
        if _vercel_origin not in CORS_ALLOWED_ORIGINS:
            CORS_ALLOWED_ORIGINS.append(_vercel_origin)
        if _vercel_origin not in CSRF_TRUSTED_ORIGINS:
            CSRF_TRUSTED_ORIGINS.append(_vercel_origin)

if not DEBUG or _IS_CLOUD_PROD or _IS_VERCEL:
    SECURE_PROXY_SSL_HEADER = ('HTTP_X_FORWARDED_PROTO', 'https')
    USE_X_FORWARDED_HOST = True

if not DEBUG:
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_CONTENT_TYPE_NOSNIFF = True
    X_FRAME_OPTIONS = 'DENY'

# Celery Configuration
REDIS_URL = os.environ.get('REDIS_URL') or 'redis://localhost:6379/0'
CELERY_BROKER_URL = os.environ.get('CELERY_BROKER_URL') or REDIS_URL
CELERY_RESULT_BACKEND = os.environ.get('CELERY_RESULT_BACKEND') or REDIS_URL
CELERY_ACCEPT_CONTENT = ['json']
CELERY_TASK_SERIALIZER = 'json'
CELERY_RESULT_SERIALIZER = 'json'
CELERY_TIMEZONE = 'UTC'
_EAGER_RAW = (
    os.environ.get('CELERY_TASK_ALWAYS_EAGER')
    or os.environ.get('CELERY_ALWAYS_EAGER')
    or ('True' if (_IS_CLOUD_PROD or _IS_VERCEL) and not os.environ.get('REDIS_URL') else 'False')
)
CELERY_TASK_ALWAYS_EAGER = _EAGER_RAW.strip().lower() in ('1', 'true', 'yes')
CELERY_TASK_EAGER_PROPAGATES = CELERY_TASK_ALWAYS_EAGER

# ML Model Paths
YOLO26_MODEL_PATH = str(BASE_DIR / "yolo26s.pt")
XGBOOST_MODEL_PATH = str(PROJECT_ROOT / "ml" / "models" / "risk_model.pkl")
