# 検証用の Aurora。本番のスナップショットから復元する。
# staging_snapshot_identifier を null に戻すと削除される（最終スナップショットは取らない）

resource "random_password" "staging_db" {
  count   = local.staging ? 1 : 0
  length  = 32
  special = false
}

data "aws_db_cluster_snapshot" "staging_source" {
  count                          = local.staging ? 1 : 0
  db_cluster_snapshot_identifier = var.staging_snapshot_identifier
}

resource "aws_security_group" "staging_db" {
  count       = local.staging ? 1 : 0
  name        = "${var.name}-staging-db"
  description = "donation tracker staging Aurora"
  vpc_id      = var.vpc_id
}

resource "aws_vpc_security_group_ingress_rule" "staging_db" {
  for_each = local.staging ? toset(concat([aws_security_group.app.id], var.db_admin_security_group_ids)) : toset([])

  security_group_id            = aws_security_group.staging_db[0].id
  referenced_security_group_id = each.value
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

resource "aws_rds_cluster" "staging" {
  count = local.staging ? 1 : 0

  cluster_identifier     = "${var.name}-staging"
  snapshot_identifier    = var.staging_snapshot_identifier
  engine                 = data.aws_db_cluster_snapshot.staging_source[0].engine
  engine_version         = data.aws_db_cluster_snapshot.staging_source[0].engine_version
  db_subnet_group_name   = var.db_subnet_group_name
  vpc_security_group_ids = [aws_security_group.staging_db[0].id]
  # 本番と同じパスワードを使い回さないよう、復元後に変更する
  master_password     = random_password.staging_db[0].result
  skip_final_snapshot = true
  apply_immediately   = true

  lifecycle {
    ignore_changes = [snapshot_identifier]
  }
}

resource "aws_rds_cluster_instance" "staging" {
  count = local.staging ? 1 : 0

  identifier          = "${var.name}-staging-1"
  cluster_identifier  = aws_rds_cluster.staging[0].id
  engine              = aws_rds_cluster.staging[0].engine
  engine_version      = aws_rds_cluster.staging[0].engine_version
  instance_class      = var.staging_instance_class
  publicly_accessible = false
  apply_immediately   = true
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
    username = aws_rds_cluster.staging[0].master_username
    password = random_password.staging_db[0].result
  })
}
