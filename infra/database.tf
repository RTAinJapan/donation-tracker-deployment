# 検証用の RDS for PostgreSQL。本番のスナップショットから復元する。
# staging_snapshot_identifier を null に戻すと削除される（最終スナップショットは取らない）

resource "random_password" "staging_db" {
  count   = local.staging ? 1 : 0
  length  = 32
  special = false
}

data "aws_db_snapshot" "staging_source" {
  count                  = local.staging ? 1 : 0
  db_snapshot_identifier = var.staging_snapshot_identifier
}

resource "aws_security_group" "staging_db" {
  count       = local.staging ? 1 : 0
  name        = "${var.name}-staging-db"
  description = "donation tracker staging RDS"
  vpc_id      = var.vpc_id
}

resource "aws_vpc_security_group_ingress_rule" "staging_db" {
  # for_each のキーは plan 時に決まっている必要があるので、固定の名前をキーにする
  # (app の SG ID は apply するまで分からないため、値側に置く)
  for_each = local.staging ? merge(
    { app = aws_security_group.app.id },
    { for i, id in var.db_admin_security_group_ids : "admin-${i}" => id },
  ) : {}

  security_group_id            = aws_security_group.staging_db[0].id
  referenced_security_group_id = each.value
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

resource "aws_db_instance" "staging" {
  count = local.staging ? 1 : 0

  identifier          = "${var.name}-staging"
  snapshot_identifier = var.staging_snapshot_identifier
  engine              = data.aws_db_snapshot.staging_source[0].engine
  engine_version      = data.aws_db_snapshot.staging_source[0].engine_version
  # 暗号化はスナップショットから引き継がれる。書いておかないと、
  # Terraform が「未指定（null）に戻す」差分を出して毎回作り直してしまう
  storage_encrypted      = data.aws_db_snapshot.staging_source[0].encrypted
  instance_class         = var.staging_instance_class
  db_subnet_group_name   = var.db_subnet_group_name
  vpc_security_group_ids = [aws_security_group.staging_db[0].id]
  publicly_accessible    = false
  multi_az               = false
  # 本番と同じパスワードを使い回さないよう、復元後に変更する
  password                = random_password.staging_db[0].result
  backup_retention_period = 0
  skip_final_snapshot     = true
  deletion_protection     = false
  apply_immediately       = true

  lifecycle {
    ignore_changes = [snapshot_identifier]
  }
}

resource "aws_secretsmanager_secret" "staging_db" {
  count                   = local.staging ? 1 : 0
  name                    = "${var.name}/staging-db"
  recovery_window_in_days = 0
}

resource "aws_secretsmanager_secret_version" "staging_db" {
  count     = local.staging ? 1 : 0
  secret_id = aws_secretsmanager_secret.staging_db[0].id
  secret_string = jsonencode({
    username = aws_db_instance.staging[0].username
    password = random_password.staging_db[0].result
  })
}
