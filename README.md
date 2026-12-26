# donation-tracker-deployment

RTAinJapan の Donation Tracker を、コンテナとして動かすためのリポジトリです。
本番は ECS Fargate で動かし、ALB（HTTPS）から公開します。

```
tracker.rtain.jp（XServer の DNS で ALB に CNAME）
   │ HTTPS（ACM の証明書）
   ▼
ALB ── HTTP → HTTPS へリダイレクト
   │ HTTP :8000
   ▼
ECS Fargate タスク（app）: uvicorn（ASGI）で HTTP と /ws/ を1プロセスで受ける。静的ファイルは WhiteNoise
   ├ RDS for PostgreSQL
   └ ElastiCache for Valkey（ノード1台、TLS）… Channels のレイヤー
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
| `POSTGRES_HOST` / `POSTGRES_PORT` / `POSTGRES_DB` | RDS のエンドポイント / `5432` / `tracker` | |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` | （Secrets Manager） | RDS のシークレットの `username` / `password` キーを割り当てる |
| `POSTGRES_SSLMODE` | `require` | |
| `REDIS_URL` | `rediss://<エンドポイント>:6379` | ElastiCache は TLS を有効にしている。空ならプロセス内のレイヤー（1プロセスのみ） |
| `EMAIL_URL` | `consolemail://` | post_office が使う送信先。メール機能は使わないので、送らずにログへ出す |
| `DEFAULT_FROM_EMAIL` | | |
| `PAYPAL_TEST` | `false` | |
| `TRACKER_PRIVACY_POLICY_URL` | 既定: `https://rtain.jp/privacy-policy/` | |
| `TRACKER_SWEEPSTAKES_URL` | | 賞品を扱うなら必須 |
| `LOG_LEVEL` | `INFO` | |

## ALB 越しの HTTPS

TLS は ALB で終端し、タスクには平文の HTTP で届きます。
uvicorn は `--proxy-headers` で起動し、`FORWARDED_ALLOW_IPS` に入っている送信元からの
`X-Forwarded-Proto` と `X-Forwarded-For` を信頼して、スキーム（https）とクライアントの IP を設定します。
既定は `127.0.0.1` で、ECS のタスク定義では `*` にしています（タスクのセキュリティグループが ALB からの通信しか通さないため）。
PayPal の署名がクライアントの IP を使うので、ここは大事です。

## migrate などの管理コマンド

同じイメージでコマンドを差し替えて実行します。

```sh
docker run --rm --env-file .env tracker-app python manage.py migrate --noinput
```

本番では、ALB につながない manage 用のタスク定義（`tracker-manage`）で `aws ecs run-task` します。

## 本番へのデプロイ

`.github/workflows/deploy.yml`（手動実行）で、ビルド → ECR → `migrate` → ECS サービスの更新まで行います。
タスク定義は `ecs/task-definition.json` にあり、manage 用（app だけ）はワークフローの中でここから作ります。
AWS の環境は [infra/](infra/README.md) の Terraform で作ります。

## ローカルで動かす

```sh
cp .env.example .env   # DJANGO_SECRET_KEY を設定する
docker compose up -d --build
docker compose exec app python manage.py migrate
docker compose exec app python manage.py createsuperuser
```

http://localhost:8000 と http://localhost:8000/admin/ で確認できます。

## 運用ツール

- [tools/bid-import/](tools/bid-import/README.md): 寄付額投票をスプレッドシートから tracker に投入する Apps Script（API 経由）。
- [tools/donation-graph/](tools/donation-graph/README.md): イベントごとの寄付総額の推移を折れ線グラフにする単独のアプリ（公開 API を読むだけ）。
