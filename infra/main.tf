data "aws_caller_identity" "current" {}

locals {
  account_id = data.aws_caller_identity.current.account_id
  db_enabled = var.db_snapshot_identifier != null

  db_host       = one(aws_db_instance.app[*].address)
  db_secret_arn = one(aws_secretsmanager_secret.db[*].arn)

  redis_url = "rediss://${aws_elasticache_replication_group.valkey.primary_endpoint_address}:6379"
}

check "database_settings" {
  assert {
    condition     = local.db_host != null && local.db_secret_arn != null
    error_message = "db_snapshot_identifier（DB の復元元のスナップショット）が指定されていない"
  }
}
