"""
RTAinJapan donation tracker の Django 設定。

設定値はすべて環境変数から読む。本番（ECS）ではタスク定義の environment / secrets で渡し、
ローカルでは .env（.env.example をコピー）から読む。秘密情報はイメージに入れない。
"""

from pathlib import Path

import environ

BASE_DIR = Path(__file__).resolve().parent.parent

env = environ.Env()
# ローカル開発用。ファイルが無ければ何もしない（本番はタスク定義の環境変数を使う）
environ.Env.read_env(BASE_DIR / '.env')

# ---- 基本 ----

SECRET_KEY = env.str('DJANGO_SECRET_KEY')
# 鍵をローテーションするときは、古い鍵をここに入れておくとセッションや署名が切れない
SECRET_KEY_FALLBACKS = env.list('DJANGO_SECRET_KEY_FALLBACKS', default=[])
DEBUG = env.bool('DJANGO_DEBUG', default=False)

ALLOWED_HOSTS = env.list(
    'DJANGO_ALLOWED_HOSTS', default=['localhost', '127.0.0.1'] if DEBUG else []
)
# 例: https://tracker.rtain.jp
CSRF_TRUSTED_ORIGINS = env.list('DJANGO_CSRF_TRUSTED_ORIGINS', default=[])

INSTALLED_APPS = [
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'whitenoise.runserver_nostatic',
    'django.contrib.staticfiles',
    'channels',
    'post_office',
    'paypal.standard.ipn',
    'tracker',
    'timezone_field',
    'mptt',
]

MIDDLEWARE = [
    # ALLOWED_HOSTS の検証より前に /healthz を返す（ECS のヘルスチェックは 127.0.0.1 から来るため）
    'tracker_deployment.middleware.HealthCheckMiddleware',
    'django.middleware.security.SecurityMiddleware',
    'whitenoise.middleware.WhiteNoiseMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.locale.LocaleMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
]

ROOT_URLCONF = 'tracker_deployment.urls'

# paypal など、主キーの型を指定していないアプリの既定（BigAutoField にするとマイグレーションが必要になる）
DEFAULT_AUTO_FIELD = 'django.db.models.AutoField'

SILENCED_SYSTEM_CHECKS = [
    # HTTPS へのリダイレクトは ALB で行う。HSTS は動作確認が済んでから有効にする
    'security.W004',
    'security.W008',
    # 賞品画像の保存先（STORAGES['prizes']）は未設定。default を使う
    'tracker.I118',
]

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.debug',
                'django.template.context_processors.request',
                'django.template.context_processors.i18n',
                'django.template.context_processors.static',
                'django.template.context_processors.tz',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
            ],
        },
    },
]

WSGI_APPLICATION = 'tracker_deployment.wsgi.application'
ASGI_APPLICATION = 'tracker_deployment.asgi.application'

# ---- データベース ----
# Secrets Manager の RDS 用シークレット（JSON）から、キーごとに環境変数へ割り当てる想定

DATABASES = {
    'default': {
        'ENGINE': 'django.db.backends.postgresql',
        'NAME': env.str('POSTGRES_DB', default='tracker'),
        'USER': env.str('POSTGRES_USER', default='postgres'),
        'PASSWORD': env.str('POSTGRES_PASSWORD', default=''),
        'HOST': env.str('POSTGRES_HOST', default='localhost'),
        'PORT': env.int('POSTGRES_PORT', default=5432),
        'OPTIONS': {
            'sslmode': env.str('POSTGRES_SSLMODE', default='prefer'),
        },
    }
}

# ---- Channels（WebSocket）----
# 本番は ElastiCache for Valkey（ノード1台）。TLS 必須なので rediss:// で渡す。
# 未設定ならプロセス内のレイヤーを使う（1プロセスで動かすローカル開発向け）

REDIS_URL = env.str('REDIS_URL', default='')
if REDIS_URL:
    CHANNEL_LAYERS = {
        'default': {
            'BACKEND': 'channels_redis.core.RedisChannelLayer',
            'CONFIG': {
                'hosts': [
                    {
                        'address': REDIS_URL,
                        # redis-py 8 の既定の読み取りタイムアウト（5秒）は、channels-redis が
                        # 待ち受けに使う BZPOPMIN の 5 秒と同じで、待機中の WebSocket が切れてしまう
                        'socket_timeout': 30,
                    }
                ]
            },
        }
    }
else:
    CHANNEL_LAYERS = {'default': {'BACKEND': 'channels.layers.InMemoryChannelLayer'}}

# ---- パスワード ----

AUTH_PASSWORD_VALIDATORS = [
    {
        'NAME': 'django.contrib.auth.password_validation.UserAttributeSimilarityValidator'
    },
    {'NAME': 'django.contrib.auth.password_validation.MinimumLengthValidator'},
    {'NAME': 'django.contrib.auth.password_validation.CommonPasswordValidator'},
    {'NAME': 'django.contrib.auth.password_validation.NumericPasswordValidator'},
]

# ---- 言語とタイムゾーン ----

LANGUAGE_CODE = 'ja'
# 使える言語を日本語だけにする。tracker はブラウザの言語（Accept-Language）を見て
# 表示言語を選ぶが、選べるのが日本語だけなので、英語のブラウザでも常に日本語になる
LANGUAGES = [('ja', '日本語')]
TIME_ZONE = 'Asia/Tokyo'
USE_I18N = True
USE_TZ = True

# ---- 静的ファイル（WhiteNoise でアプリから配信）----

STATIC_URL = '/static/'
STATIC_ROOT = BASE_DIR / 'staticfiles'
STORAGES = {
    'default': {'BACKEND': 'django.core.files.storage.FileSystemStorage'},
    # Manifest 版（ファイル名にハッシュを付ける）は、tracker の main.css が静的ファイルの外
    # （../fonts/）を参照しているため collectstatic が失敗する。圧縮だけ行う版を使う
    'staticfiles': {'BACKEND': 'whitenoise.storage.CompressedStaticFilesStorage'},
}

# ---- メール（post_office 経由で送る）----
# RTAinJapan ではメール機能を使わないので、本番も EMAIL_URL=consolemail://（送らずログに出す）

EMAIL_BACKEND = 'post_office.EmailBackend'
_email = env.email_url(
    'EMAIL_URL',
    default='consolemail://' if DEBUG else 'smtp://localhost:25',
)
POST_OFFICE = {'BACKENDS': {'default': _email['EMAIL_BACKEND']}}
EMAIL_HOST = _email.get('EMAIL_HOST', '')
EMAIL_PORT = _email.get('EMAIL_PORT', 25)
EMAIL_HOST_USER = _email.get('EMAIL_HOST_USER', '')
EMAIL_HOST_PASSWORD = _email.get('EMAIL_HOST_PASSWORD', '')
EMAIL_USE_TLS = _email.get('EMAIL_USE_TLS', False)
EMAIL_USE_SSL = _email.get('EMAIL_USE_SSL', False)
DEFAULT_FROM_EMAIL = env.str('DEFAULT_FROM_EMAIL', default='webmaster@localhost')
SERVER_EMAIL = DEFAULT_FROM_EMAIL

# ---- ALB 越しの HTTPS ----
# TLS は ALB で終端し、タスクには平文の HTTP で届く。
# スキームとクライアント IP は uvicorn の --proxy-headers が X-Forwarded-* から設定する

if not DEBUG:
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True

# ---- ログ（標準出力 → CloudWatch Logs）----

LOGGING = {
    'version': 1,
    'disable_existing_loggers': False,
    'handlers': {'console': {'class': 'logging.StreamHandler'}},
    'root': {'handlers': ['console'], 'level': env.str('LOG_LEVEL', default='INFO')},
}

# ---- トラッカー ----

PAYPAL_TEST = env.bool('PAYPAL_TEST', default=True)
TRACKER_HAS_CELERY = False
TRACKER_PRIVACY_POLICY_URL = env.str(
    'TRACKER_PRIVACY_POLICY_URL', default='https://rtain.jp/privacy-policy/'
)
TRACKER_SWEEPSTAKES_URL = env.str('TRACKER_SWEEPSTAKES_URL', default='')
TRACKER_LOGO = env.str('TRACKER_LOGO', default='')
# 1 件あたりの寄付額の上限（円）。tracker 本体の既定値は 60000。
# 寄付画面の入力チェックはイベントごとの上限（Maximum PayPal Donation）を見ず、常にこの値を使うので、
# イベントの上限をこれより高くしても、画面からはこの額までしか寄付できない
TRACKER_PAYPAL_MAXIMUM_AMOUNT = 100000
