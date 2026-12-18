data "aws_caller_identity" "current" {}

locals {
  account_id = data.aws_caller_identity.current.account_id
  staging    = var.staging_snapshot_identifier != null

  db_host       = var.database == "staging" ? one(aws_rds_cluster.staging[*].endpoint) : var.production_db_host
  db_secret_arn = var.database == "staging" ? one(aws_secretsmanager_secret.staging_db[*].arn) : var.production_db_secret_arn

  redis_url = "rediss://${aws_elasticache_serverless_cache.valkey.endpoint[0].address}:${aws_elasticache_serverless_cache.valkey.endpoint[0].port}"
}

check "database_settings" {
  assert {
    condition     = local.db_host != null && local.db_secret_arn != null
    error_message = "database = staging なら staging_snapshot_identifier を、production なら production_db_host と production_db_secret_arn を指定する"
  }
}
