# infra（Terraform）

AWS の環境を Terraform で作ります。作るものは次のとおりです。

- ECR リポジトリ、CloudWatch Logs のロググループ、ECS クラスターとサービス（タスク数 0 で作る）
- タスク用のセキュリティグループ（受信ルールなし）、Valkey（ElastiCache、ノード1台。Serverless は channels-redis の Lua スクリプトを受け付けないため使わない）
- Secrets Manager の `tracker/app`（`DJANGO_SECRET_KEY` は自動生成）
- IAM ロール 3 つ（タスク実行、タスク、GitHub Actions 用の OIDC）
- ALB（HTTPS と、HTTP からのリダイレクト）、ACM の証明書
- タスク専用のパブリックサブネット（既存の IGW 向けルートテーブルに関連付け）
- アプリの RDS for PostgreSQL（`db_snapshot_identifier` のスナップショットから復元。`database` が `staging` なら検証用、`production` なら削除保護とバックアップ付きの本番用）

既存の VPC とサブネットは作らずに、ID を変数で受け取ります。旧 tracker の RDS には触りません。
タスク定義のリビジョンとサービスのタスク数は、Terraform ではなくデプロイのワークフローと手作業で変えます。

## 必要なもの

- Terraform 1.10 以上、AWS CLI、`jq`、`gh`（GitHub CLI）
- AWS の管理者権限の認証情報
- `rtain.jp` の DNS（XServer）にレコードを追加できること

## 最初に 1 回だけ: state 用のバケット

Terraform が作ったものの記録（state）を置くバケットです。ここだけは手で作ります。

```sh
aws s3api create-bucket --bucket rtainjapan-terraform-state \
  --region ap-northeast-1 --create-bucket-configuration LocationConstraint=ap-northeast-1
aws s3api put-bucket-versioning --bucket rtainjapan-terraform-state \
  --versioning-configuration Status=Enabled
```

state にはパスワードなどの値も入ります。バケットは既定で暗号化され、公開もブロックされていますが、
読める IAM ユーザーは必要な人だけにしてください。

## 使い方

```sh
cd infra
cp backend.hcl.example backend.hcl
cp terraform.tfvars.example terraform.tfvars   # 値を埋める
terraform init -backend-config=backend.hcl

# 1. 先に証明書だけ作り、検証用の CNAME を出す
terraform apply -target=aws_acm_certificate.app
terraform output -json acm_validation_records
```

`acm_validation_records`（`_xxxx.tracker-next.rtain.jp` のような名前）を、XServer の DNS 設定に CNAME として追加します。
数分〜数十分で ACM の証明書が「発行済み」になります。

```sh
# 2. 残りを全部作る（証明書の発行を待ってから ALB のリスナーを作る）
terraform plan
terraform apply
```

最後に、`terraform output -json app_dns_record`（`tracker-next.rtain.jp` → ALB の DNS 名）を XServer に CNAME として追加すると、サイトが開けるようになります。

### GitHub の変数を登録する

`github_variables` の出力を、リポジトリの `production` 環境の変数としてまとめて登録します。

```sh
REPO=RTAinJapan/donation-tracker-deployment
gh api -X PUT repos/$REPO/environments/production >/dev/null
terraform output -json github_variables | jq -r 'to_entries[] | [.key, .value] | @tsv' |
  while IFS=$'\t' read -r key value; do
    gh variable set "$key" --env production --repo "$REPO" --body "$value"
  done
```

`terraform apply` で DB の接続先などが変わったときは、これをもう一度実行します。

### 最初のデプロイ

1. Actions → Deploy → Run workflow でデプロイする（最初は ECR にイメージが無いので、サービスはタスク数 0 のまま）
2. タスクを起動する: `aws ecs update-service --cluster tracker --service tracker --desired-count 1`

### 検証用の DB を片付ける

```sh
aws ecs update-service --cluster tracker --service tracker --desired-count 0
```

そのあと `terraform.tfvars` の `db_snapshot_identifier` を消して `terraform apply` すると、
検証用の DB とそのシークレットが削除されます。

## 本番の切り替えのとき

`terraform.tfvars` を次のように変えて `terraform apply` し、GitHub の変数を登録し直します。

- `database = "production"`、`db_snapshot_identifier` に旧 tracker を止めてから取った本番のスナップショット、`db_instance_class` に旧 RDS と同じクラスにして、`terraform apply -replace='aws_db_instance.app[0]'` する（`-replace` が無いと検証用 DB の改名になる）。新しい DB（`tracker-production`）が作られ、旧 RDS には触らない。旧 RDS は問題が無いのを確かめてから手で消す
- `app_host = "tracker.rtain.jp"`、`paypal_test = false`（メール機能は使わないので `email_url` は既定の `consolemail://` のまま）
- ホスト名が変わると証明書が作り直しになるので、検証のときと同じく、先に `-target=aws_acm_certificate.app` で証明書を作り、検証用の CNAME を XServer に追加してから全体を apply する。`-target` の apply は、古い証明書がまだ ALB で使われているため、その削除が 10 分ほど止まったあとエラーになるが、想定どおり（古い証明書は全体の apply のあとに消える）
- 最後に、XServer の `tracker.rtain.jp` のレコードを、今の EC2 の IP（A レコード）から ALB の DNS 名への CNAME に置き換える

## テスト環境

本番とまったく同じ構成（ALB・Fargate・Valkey・RDS）を、名前を変えてもう 1 セット作ります。
同じ Terraform のコードを、**別の state** と**別の変数ファイル**で使います。

| | 本番 | テスト環境 |
|---|---|---|
| コマンド | `terraform ...` | `./test-env.sh ...` |
| state（S3 の key） | `backend.hcl` の key | `backend-test.hcl` の key（`donation-tracker/test.tfstate`） |
| 変数 | `terraform.tfvars` | `terraform.tfvars` の上に `test.tfvars` を重ねる |
| リソース名 | `tracker-*` | `tracker-test-*` |
| URL | tracker.rtain.jp | tracker-test.rtain.jp |
| GitHub の環境 | `production`（main だけ） | `test`（どのブランチからでも） |
| DB | `tracker-production`（削除保護あり） | `tracker-test-staging`（本番のスナップショットから。削除保護なし） |

`./test-env.sh` は、作業用ディレクトリ（`.terraform-test`）・state・変数ファイルを毎回まとめて切り替えます。
本番の state を指していたり、`name` が `tracker` のままだったり、本番の `terraform.tfvars` の値が
テスト環境に紛れ込みそうなときは、何もせずに止まります。テスト環境では `terraform` を直接打たないでください。

### 作る

```sh
cd infra
cp backend-test.hcl.example backend-test.hcl
cp test.tfvars.example test.tfvars   # 値を埋める（VPC などは本番の terraform.tfvars と同じ値）

# DB の元にする本番のスナップショットを取る（本番の DB は止まらない）
aws rds create-db-snapshot --db-instance-identifier tracker-production \
  --db-snapshot-identifier tracker-test-seed-20261221
aws rds wait db-snapshot-available --db-snapshot-identifier tracker-test-seed-20261221

./test-env.sh init
./test-env.sh apply -target=aws_acm_certificate.app
./test-env.sh output -json acm_validation_records   # XServer に CNAME を追加
./test-env.sh plan     # 「tracker-test-」で始まるものが作られるだけか確かめる
./test-env.sh apply
./test-env.sh output -json app_dns_record           # XServer に CNAME を追加（ホスト名は tracker-test）
```

`plan` に `tracker-` だけのもの（本番）の変更や削除が出たら、apply せずに止めてください。

### GitHub の test 環境と最初のデプロイ

```sh
REPO=RTAinJapan/donation-tracker-deployment
gh api -X PUT repos/$REPO/environments/test >/dev/null
./test-env.sh output -json github_variables | jq -r 'to_entries[] | [.key, .value] | @tsv' |
  while IFS=$'\t' read -r key value; do
    gh variable set "$key" --env test --repo "$REPO" --body "$value"
  done
```

Actions → Deploy → Run workflow で、試したいブランチと `environment: test` を選んで実行し、
`aws ecs update-service --cluster tracker-test --service tracker-test --desired-count 1` でタスクを起動します。

### データを本番の最新に入れ替える

本番のスナップショットを新しく取り、`test.tfvars` の `db_snapshot_identifier` をその名前にして
`./test-env.sh apply` すると、テスト環境の DB だけが作り直されます（中身は丸ごと入れ替わる）。
DB の接続先が変わるので、そのあと GitHub の変数を登録し直してから、もう一度デプロイします。

### 使わないあいだ止める・片付ける

常時動かすと、ALB・Valkey・RDS・Fargate・パブリック IP で月 80 ドル前後かかります（概算）。

- タスクだけ止める: `aws ecs update-service --cluster tracker-test --service tracker-test --desired-count 0`
- DB も消す: `test.tfvars` の `db_snapshot_identifier` を `null` にして `./test-env.sh apply`
- 全部消す: `./test-env.sh destroy`（ECR にイメージが残っていると失敗するので、先にイメージを消す）

テスト環境の DB には本番のデータ（寄付者の名前やメールアドレスを含む）が入ります。
管理画面のログイン（tracker のユーザーとパスワード）も本番と同じなので、URL やアカウントの扱いは本番と同じように注意してください。
