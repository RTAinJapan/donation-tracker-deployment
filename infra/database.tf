# アプリが使う RDS for PostgreSQL。本番 RDS のスナップショットから復元して作る。
#
# - database = "staging"    … 検証用（tracker-staging）。削除保護・バックアップなし
# - database = "production" … 本番用（tracker-production）。削除保護と 7 日分の自動バックアップあり
#
# 切り替えの日は、旧 tracker を止めてから取ったスナップショットを db_snapshot_identifier に
# 指定し、database = "production" にして apply する。旧 RDS には触らないので、
# 戻すときは旧 tracker を起動し直すだけでよい。
#
# database か db_snapshot_identifier を変えると、DB は消してスナップショットから作り直す
# （terraform_data.db_source 経由）。AWS プロバイダーは identifier の変更を「名前の変更」として
# 扱うので、これが無いと検証用の DB の名前を変えただけのものが本番になってしまう。
# 本番は削除保護があるので、うっかり変えても作り直しはエラーで止まる。
# ただし terraform_data.db_source を初めて作る apply では作り直しが起きないので、
# 切り替えの日は `terraform apply -replace='aws_db_instance.app[0]'` で明示的に作り直す。
# null にすると DB を削除する（検証用の片付け用。本番は削除保護で止まる）。

locals {
  production_db = var.database == "production"
}

resource "random_password" "db" {
  count   = local.db_enabled ? 1 : 0
  length  = 32
  special = false
}

data "aws_db_snapshot" "source" {
  count                  = local.db_enabled ? 1 : 0
  db_snapshot_identifier = var.db_snapshot_identifier
}

# DB の「中身の出どころ」。これが変わったら DB を作り直す
resource "terraform_data" "db_source" {
  count = local.db_enabled ? 1 : 0
  input = {
    database = var.database
    snapshot = var.db_snapshot_identifier
  }
}

resource "aws_security_group" "db" {
  count       = local.db_enabled ? 1 : 0
  name        = "${var.name}-${var.database}-db"
  description = "donation tracker ${var.database} RDS"
  vpc_id      = var.vpc_id
}

resource "aws_vpc_security_group_ingress_rule" "db" {
  # for_each のキーは plan 時に決まっている必要があるので、固定の名前をキーにする
  # (app の SG ID は apply するまで分からないため、値側に置く)
  for_each = local.db_enabled ? merge(
    { app = aws_security_group.app.id },
    { for i, id in var.db_admin_security_group_ids : "admin-${i}" => id },
  ) : {}

  security_group_id            = aws_security_group.db[0].id
  referenced_security_group_id = each.value
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

resource "aws_db_instance" "app" {
  count = local.db_enabled ? 1 : 0

  identifier          = "${var.name}-${var.database}"
  snapshot_identifier = var.db_snapshot_identifier
  engine              = data.aws_db_snapshot.source[0].engine
  engine_version      = data.aws_db_snapshot.source[0].engine_version
  # 暗号化はスナップショットから引き継がれる。書いておかないと、
  # Terraform が「未指定（null）に戻す」差分を出して毎回作り直してしまう
  storage_encrypted      = data.aws_db_snapshot.source[0].encrypted
  instance_class         = var.db_instance_class
  db_subnet_group_name   = var.db_subnet_group_name
  vpc_security_group_ids = [aws_security_group.db[0].id]
  publicly_accessible    = false
  multi_az               = false
  # 旧環境と同じパスワードを使い回さないよう、復元後に変更する
  password                  = random_password.db[0].result
  backup_retention_period   = local.production_db ? 7 : 0
  deletion_protection       = local.production_db
  skip_final_snapshot       = !local.production_db
  final_snapshot_identifier = local.production_db ? "${var.name}-production-final" : null
  apply_immediately         = true

  lifecycle {
    # スナップショットの指定が変わったときの作り直しは replace_triggered_by で行う
    ignore_changes       = [snapshot_identifier]
    replace_triggered_by = [terraform_data.db_source[0]]
  }
}

resource "aws_secretsmanager_secret" "db" {
  count                   = local.db_enabled ? 1 : 0
  name                    = "${var.name}/${var.database}-db"
  recovery_window_in_days = local.production_db ? 7 : 0
}

resource "aws_secretsmanager_secret_version" "db" {
  count     = local.db_enabled ? 1 : 0
  secret_id = aws_secretsmanager_secret.db[0].id
  secret_string = jsonencode({
    username = aws_db_instance.app[0].username
    password = random_password.db[0].result
  })
}

# 以前の名前（検証用だけだったころ）から引き継ぐ
moved {
  from = random_password.staging_db
  to   = random_password.db
}
moved {
  from = aws_security_group.staging_db
  to   = aws_security_group.db
}
moved {
  from = aws_vpc_security_group_ingress_rule.staging_db
  to   = aws_vpc_security_group_ingress_rule.db
}
moved {
  from = aws_db_instance.staging
  to   = aws_db_instance.app
}
moved {
  from = aws_secretsmanager_secret.staging_db
  to   = aws_secretsmanager_secret.db
}
moved {
  from = aws_secretsmanager_secret_version.staging_db
  to   = aws_secretsmanager_secret_version.db
}
