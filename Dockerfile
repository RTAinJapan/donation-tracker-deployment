# syntax=docker/dockerfile:1

# ---- 1. フロントエンド（webpack）のビルド ----
FROM node:24-bookworm-slim AS frontend
WORKDIR /src
# 依存の取得をキャッシュしやすいように、先に定義ファイルだけコピーする
COPY donation-tracker/package.json donation-tracker/yarn.lock donation-tracker/.yarnrc.yml ./
COPY donation-tracker/.yarn ./.yarn
# puppeteer はフロントエンドのテスト用。ビルドには不要なので Chrome をダウンロードさせない
ENV PUPPETEER_SKIP_DOWNLOAD=1
# イメージ付属の yarn 1 が、リポジトリ同梱の yarn 3.5.0（.yarnrc.yml の yarnPath）に処理を渡す
RUN yarn install --immutable
COPY donation-tracker/ ./
RUN yarn build

# ---- 2. Python の依存をビルド ----
FROM python:3.11-slim-bookworm AS python-build
ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN python -m venv /venv
ENV PATH=/venv/bin:$PATH
COPY requirements.txt /tmp/requirements.txt
RUN pip install -r /tmp/requirements.txt
# webpack の成果物（tracker/static/gen）を含めた状態で tracker をインストールする
WORKDIR /tmp/donation-tracker
COPY --from=frontend /src/setup.py /src/pyproject.toml /src/MANIFEST.in /src/README.md /src/LICENSE ./
COPY --from=frontend /src/tracker ./tracker
RUN pip install /tmp/donation-tracker
# 翻訳（.po → .mo）をコンパイルする。tracker の依存に入っている Babel を使うので gettext は不要
# python -I: 今いるディレクトリ（ソースの ./tracker）ではなく、/venv にインストールした tracker を見る。
# ソース側に .mo を作っても実行用イメージには入らない
RUN LOCALE_DIR="$(python -I -c 'import pathlib, tracker; print(pathlib.Path(tracker.__file__).parent / "locale")')" \
    && case "$LOCALE_DIR" in /venv/*) ;; *) echo "unexpected locale dir: $LOCALE_DIR" >&2; exit 1;; esac \
    && pybabel compile --domain django --directory "$LOCALE_DIR" \
    && test -f "$LOCALE_DIR/ja/LC_MESSAGES/django.mo"

# ---- 3. 実行用イメージ ----
FROM python:3.11-slim-bookworm AS app
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PATH=/venv/bin:$PATH \
    DJANGO_SETTINGS_MODULE=tracker_deployment.settings \
    PORT=8000 \
    WEB_CONCURRENCY=2 \
    FORWARDED_ALLOW_IPS=127.0.0.1

RUN useradd --system --uid 1000 --home /app tracker

COPY --from=python-build /venv /venv
WORKDIR /app
COPY manage.py ./
COPY tracker_deployment ./tracker_deployment

# 静的ファイルの収集はビルド時に済ませる。
# 秘密情報はイメージに入れない（ビルド時だけダミーの SECRET_KEY を使う）
RUN DJANGO_SECRET_KEY=build-only python manage.py collectstatic --no-input

USER tracker
EXPOSE 8000

HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
    CMD ["python", "-c", "import os, urllib.request; urllib.request.urlopen(f'http://127.0.0.1:{os.environ.get(\"PORT\", \"8000\")}/healthz', timeout=4)"]

# HTTP も WebSocket（/ws/）も、この1プロセス（ASGI）で受ける。
# X-Forwarded-* を信頼する送信元は FORWARDED_ALLOW_IPS（uvicorn が読む）。ECS ではタスクに
# ALB からしか届かないので、タスク定義で "*" にしている
CMD ["sh", "-c", "exec uvicorn tracker_deployment.asgi:application --host 0.0.0.0 --port ${PORT} --proxy-headers --no-server-header"]
