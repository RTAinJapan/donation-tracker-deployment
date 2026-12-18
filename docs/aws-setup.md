# AWS と Cloudflare の準備

`.github/workflows/deploy.yml` を動かす前に、一度だけ用意するものです。
例のリージョンは `ap-northeast-1`、アカウント ID は `<ACCOUNT_ID>` と書いています。

## 全体像

| もの | 名前（例） | メモ |
|---|---|---|
| ECR リポジトリ | `tracker` | |
| CloudWatch Logs のロググループ | `/ecs/tracker` | 保持期間は 30 日程度で十分 |
| ECS クラスター | `tracker` | Fargate のみ |
| ECS サービス | `tracker` | 普段はタスク1つ |
| IAM ロール | `tracker-ecs-execution` / `tracker-ecs-task` / `tracker-github-deploy` | 名前はタスク定義に書いてあるので、この名前で作る |
| Secrets Manager | `tracker/app` | JSON。キーは下を参照 |
| Secrets Manager | Aurora のシークレット | `username` と `password` のキーを使う |
| ElastiCache Serverless | Valkey | TLS 必須 |
| セキュリティグループ | `tracker-app` | 受信ルールなし。送信はすべて許可 |

## Secrets Manager: `tracker/app`

```json
{
  "DJANGO_SECRET_KEY": "...",
  "EMAIL_URL": "smtp+tls://user:password@host:587",
  "TUNNEL_TOKEN": "Cloudflare Tunnel のトークン"
}
```

## セキュリティグループ

- `tracker-app`（タスク用）: 受信ルールは**なし**。cloudflared から外向きに接続するだけなので、開けるポートはありません。
- Aurora の SG: `tracker-app` からの 5432 を許可する。
- Valkey の SG: `tracker-app` からの 6379 を許可する。

## IAM ロール

### `tracker-ecs-execution`（タスク実行ロール）

信頼ポリシーは `ecs-tasks.amazonaws.com`。マネージドポリシー `AmazonECSTaskExecutionRolePolicy` に加えて、シークレットを読む権限を付けます。

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "secretsmanager:GetSecretValue",
      "Resource": [
        "arn:aws:secretsmanager:ap-northeast-1:<ACCOUNT_ID>:secret:tracker/app-*",
        "<Aurora のシークレットの ARN>"
      ]
    }
  ]
}
```

Aurora のシークレットが KMS のカスタマーキーで暗号化されている場合は、そのキーの `kms:Decrypt` も必要です。

### `tracker-ecs-task`（タスクロール）

信頼ポリシーは `ecs-tasks.amazonaws.com`。ECS Exec（`createsuperuser` などをコンテナの中で実行する）のための権限だけ付けます。

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "ssmmessages:CreateControlChannel",
        "ssmmessages:CreateDataChannel",
        "ssmmessages:OpenControlChannel",
        "ssmmessages:OpenDataChannel"
      ],
      "Resource": "*"
    }
  ]
}
```

### `tracker-github-deploy`（GitHub Actions 用）

IAM の ID プロバイダーに `token.actions.githubusercontent.com`（対象者 `sts.amazonaws.com`）を登録し、信頼ポリシーでこのリポジトリの `production` 環境だけに絞ります。

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": {
        "Federated": "arn:aws:iam::<ACCOUNT_ID>:oidc-provider/token.actions.githubusercontent.com"
      },
      "Action": "sts:AssumeRoleWithWebIdentity",
      "Condition": {
        "StringEquals": {
          "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
          "token.actions.githubusercontent.com:sub": "repo:RTAinJapan/donation-tracker-deployment:environment:production"
        }
      }
    }
  ]
}
```

権限ポリシー:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "ecr:GetAuthorizationToken", "Resource": "*" },
    {
      "Effect": "Allow",
      "Action": [
        "ecr:BatchCheckLayerAvailability",
        "ecr:BatchGetImage",
        "ecr:CompleteLayerUpload",
        "ecr:InitiateLayerUpload",
        "ecr:PutImage",
        "ecr:UploadLayerPart"
      ],
      "Resource": "arn:aws:ecr:ap-northeast-1:<ACCOUNT_ID>:repository/tracker"
    },
    {
      "Effect": "Allow",
      "Action": [
        "ecs:RegisterTaskDefinition",
        "ecs:DescribeTaskDefinition",
        "ecs:RunTask",
        "ecs:DescribeTasks",
        "ecs:UpdateService",
        "ecs:DescribeServices"
      ],
      "Resource": "*"
    },
    {
      "Effect": "Allow",
      "Action": "iam:PassRole",
      "Resource": [
        "arn:aws:iam::<ACCOUNT_ID>:role/tracker-ecs-execution",
        "arn:aws:iam::<ACCOUNT_ID>:role/tracker-ecs-task"
      ]
    }
  ]
}
```

## GitHub の設定

リポジトリの Settings → Environments に `production` を作り、次の **Variables** を登録します（シークレットはありません。秘密情報は AWS 側にだけ置きます）。

| 変数 | 例 |
|---|---|
| `AWS_REGION` | `ap-northeast-1` |
| `AWS_ACCOUNT_ID` | `<ACCOUNT_ID>` |
| `AWS_DEPLOY_ROLE_ARN` | `arn:aws:iam::<ACCOUNT_ID>:role/tracker-github-deploy` |
| `ECR_REPOSITORY` | `tracker` |
| `ECS_CLUSTER` | `tracker` |
| `ECS_SERVICE` | `tracker` |
| `ECS_SUBNETS` | パブリックサブネットの ID（カンマ区切り） |
| `ECS_SECURITY_GROUPS` | `tracker-app` の ID |
| `APP_HOST` | `tracker.rtain.jp`（検証中はテスト用のホスト名） |
| `PAYPAL_TEST` | `false`（検証中は `true`） |
| `POSTGRES_HOST` | Aurora のクラスターエンドポイント |
| `REDIS_URL` | `rediss://<Valkey のエンドポイント>:6379` |
| `DEFAULT_FROM_EMAIL` | 送信元アドレス |
| `APP_SECRET_ARN` | `tracker/app` の完全な ARN（末尾の `-xxxxxx` まで） |
| `DB_SECRET_ARN` | Aurora のシークレットの完全な ARN |

`production` 環境に「Required reviewers」を付けておくと、デプロイの前に承認を挟めます。

## ECS サービスを作る

サービスは最初の1回だけ CLI で作ります。その後のタスク定義の更新はワークフローが行います。

サービスを作るにはタスク定義が1つ要るので、先に手元で登録しておきます。イメージはまだ無いので仮のままで構いません。
サービスはタスク数 0 で作るので、このタスク定義で起動されることはありません。

```sh
# GitHub に登録するのと同じ値を環境変数に入れておく
export AWS_ACCOUNT_ID=... AWS_REGION=ap-northeast-1 APP_HOST=... PAYPAL_TEST=... POSTGRES_HOST=... REDIS_URL=... \
  DEFAULT_FROM_EMAIL=... APP_SECRET_ARN=... DB_SECRET_ARN=...
jq -f ecs/substitute-env.jq ecs/task-definition.json > /tmp/service.json
aws ecs register-task-definition --cli-input-json file:///tmp/service.json
```

```sh
aws ecs create-service \
  --cluster tracker \
  --service-name tracker \
  --task-definition tracker \
  --desired-count 0 \
  --launch-type FARGATE \
  --platform-version LATEST \
  --network-configuration "awsvpcConfiguration={subnets=[subnet-aaa,subnet-bbb],securityGroups=[sg-xxx],assignPublicIp=ENABLED}" \
  --deployment-configuration "minimumHealthyPercent=100,maximumPercent=200,deploymentCircuitBreaker={enable=true,rollback=true}" \
  --enable-execute-command
```

- タスク数 0 で作り、ワークフローで最初のデプロイが済んでから `aws ecs update-service --cluster tracker --service tracker --desired-count 1` で起動します。
- `minimumHealthyPercent=100,maximumPercent=200`: 新しいタスクが healthy になってから古いタスクを止めます。
- サーキットブレーカー: 新しいタスクが起動しなければ、自動で前のタスク定義に戻します。
- `assignPublicIp=ENABLED`: NAT ゲートウェイを使わずに ECR と Cloudflare へ出るためです。

ECS Exec でコンテナに入るとき:

```sh
aws ecs execute-command --cluster tracker --task <タスク ID> --container app \
  --interactive --command "python manage.py createsuperuser"
```

## Cloudflare Tunnel

1. Zero Trust → Networks → Tunnels で、cloudflared のトンネルを作る。表示されたトークンを `tracker/app` の `TUNNEL_TOKEN` に入れる。
2. Public Hostname に `tracker.rtain.jp` → `http://localhost:8000` を追加する。
   切り替えまでは、今の DNS レコードと重ならないように、テスト用のホスト名（例: `tracker-next.rtain.jp`）で動作を確認する。その場合は GitHub の変数 `APP_HOST` もそのホスト名にする。
3. SSL/TLS → Edge Certificates で「Always Use HTTPS」をオンにする（HTTPS へのリダイレクトは Cloudflare に任せている）。
4. **PayPal IPN**: Bot Fight Mode などのボット対策が PayPal からの POST を弾かないように、WAF のカスタムルールで `/ipn/` へのリクエストをスキップ対象にする。これを忘れると寄付が反映されなくなる。

## デプロイ

> **切り替え前に実行するときの注意**: ワークフローは `POSTGRES_HOST` の DB に対して `migrate` を流します。
> 本番の Aurora を指したまま実行すると、今の本番がまだ古いコードで動いている DB のスキーマが変わってしまいます。
> 切り替え前に試すときは、スナップショットから復元した検証用のクラスターを `POSTGRES_HOST` と `DB_SECRET_ARN` に設定してください。

Actions → Deploy → Run workflow で実行します。流れは次のとおりです。

1. ARM のランナーでイメージをビルドし、ECR に `<コミットの SHA>` のタグで push する
2. `ecs/task-definition.json` を変数で埋め、manage 用のタスク定義（app だけ）も作る
3. manage 用のタスクで `migrate` を実行し、終了コードが 0 でなければ止める
4. サービスのタスク定義を更新し、安定するまで待つ

初回の移行（大きな移行）のときだけは、`skip_checks` にチェックを入れて実行します。
