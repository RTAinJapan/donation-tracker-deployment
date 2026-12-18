# donation-tracker-deployment

RTAinJapan の Donation Tracker を、コンテナとして動かすためのリポジトリです。
本番は ECS Fargate で動かし、Cloudflare Tunnel（cloudflared のサイドカー）から公開します。

```
Cloudflare（tracker.rtain.jp）
   │ Tunnel
   ▼
ECS Fargate タスク
 ├ app        : このイメージ。uvicorn（ASGI）で HTTP と /ws/ を1プロセスで受ける。静的ファイルは WhiteNoise
 └ cloudflared: localhost:8000 へ転送
     ├ Aurora PostgreSQL
     └ ElastiCache Serverless（Valkey）… Channels のレイヤー
```

## サブモジュールを取得する

Donation Tracker 本体は `donation-tracker` サブモジュールです。

```sh
git submodule update --init
```

## イメージ

`Dockerfile` は3段階でビルドします。

1. Node 24 で webpack のバンドルをビルドする
2. Python 3.11 の venv に tracker と依存をインストールし、翻訳（.po）をコンパイルする
3. 実行用のイメージに venv とこのリポジトリの設定だけを入れ、`collectstatic` を済ませておく

秘密情報はイメージに入れません。設定はすべて実行時の環境変数で渡します。

```sh
docker build -t tracker-app .
```

コンテナは `PORT`（既定 8000）で待ち受け、`/healthz` でヘルスチェックに応えます。
`WEB_CONCURRENCY`（既定 2）で uvicorn のワーカー数を変えられます。

## 環境変数

| 変数 | 本番の例 | 説明 |
|---|---|---|
| `DJANGO_SECRET_KEY` | （Secrets Manager） | 必須 |
| `DJANGO_SECRET_KEY_FALLBACKS` | | 鍵を入れ替えるときの古い鍵（カンマ区切り） |
| `DJANGO_DEBUG` | `false` | |
| `DJANGO_ALLOWED_HOSTS` | `tracker.rtain.jp` | カンマ区切り |
| `DJANGO_CSRF_TRUSTED_ORIGINS` | `https://tracker.rtain.jp` | カンマ区切り |
| `POSTGRES_HOST` / `POSTGRES_PORT` / `POSTGRES_DB` | Aurora のエンドポイント / `5432` / `tracker` | |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` | （Secrets Manager） | RDS のシークレットの `username` / `password` キーを割り当てる |
| `POSTGRES_SSLMODE` | `require` | |
| `REDIS_URL` | `rediss://<エンドポイント>:6379` | Valkey Serverless は TLS 必須。空ならプロセス内のレイヤー（1プロセスのみ） |
| `EMAIL_URL` | `smtp+tls://user:pass@host:587` | post_office が使う送信先 |
| `DEFAULT_FROM_EMAIL` | | |
| `PAYPAL_TEST` | `false` | |
| `TRACKER_PRIVACY_POLICY_URL` | 既定: `https://rtain.jp/privacy-policy/` | |
| `TRACKER_SWEEPSTAKES_URL` | | 賞品を扱うなら必須 |
| `LOG_LEVEL` | `INFO` | |

## Cloudflare Tunnel 越しの HTTPS

TLS は Cloudflare で終端し、cloudflared から平文の HTTP で届きます。
uvicorn は `--proxy-headers --forwarded-allow-ips 127.0.0.1` で起動しているので、
同じタスクの cloudflared から来た `X-Forwarded-Proto` と `X-Forwarded-For` だけを信頼し、
スキーム（https）とクライアントの IP を設定します。PayPal の署名がクライアントの IP を使うので、ここは大事です。

HTTPS へのリダイレクトと HSTS は Cloudflare 側（Always Use HTTPS）で行います。

## migrate などの管理コマンド

同じイメージでコマンドを差し替えて実行します。

```sh
docker run --rm --env-file .env tracker-app python manage.py migrate --noinput
```

本番では、cloudflared を含まない manage 用のタスク定義（`tracker-manage`）で `aws ecs run-task` します。

## 本番へのデプロイ

`.github/workflows/deploy.yml`（手動実行）で、ビルド → ECR → `migrate` → ECS サービスの更新まで行います。
タスク定義は `ecs/task-definition.json` にあり、manage 用（app だけ）はワークフローの中でここから作ります。
AWS・GitHub・Cloudflare 側で最初に用意するものは [docs/aws-setup.md](docs/aws-setup.md) にまとめています。

## ローカルで動かす

```sh
cp .env.example .env   # DJANGO_SECRET_KEY を設定する
docker compose up -d --build
docker compose exec app python manage.py migrate
docker compose exec app python manage.py createsuperuser
```

http://localhost:8000 と http://localhost:8000/admin/ で確認できます。
