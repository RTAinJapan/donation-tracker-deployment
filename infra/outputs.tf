# GitHub の production 環境に登録する変数。README の手順で gh コマンドからまとめて登録できる
output "github_variables" {
  value = {
    AWS_REGION          = var.aws_region
    AWS_ACCOUNT_ID      = local.account_id
    AWS_DEPLOY_ROLE_ARN = aws_iam_role.github_deploy.arn
    ECR_REPOSITORY      = aws_ecr_repository.app.name
    ECS_CLUSTER         = aws_ecs_cluster.this.name
    ECS_SERVICE         = aws_ecs_service.app.name
    ECS_SUBNETS         = join(",", var.public_subnet_ids)
    ECS_SECURITY_GROUPS = aws_security_group.app.id
    APP_HOST            = var.app_host
    PAYPAL_TEST         = tostring(var.paypal_test)
    POSTGRES_HOST       = local.db_host
    DB_SECRET_ARN       = local.db_secret_arn
    REDIS_URL           = local.redis_url
    DEFAULT_FROM_EMAIL  = var.default_from_email
    APP_SECRET_ARN      = aws_secretsmanager_secret.app.arn
  }
}

output "staging_db_endpoint" {
  description = "fixes.sql を流す先（検証用クラスター）"
  value       = one(aws_rds_cluster.staging[*].endpoint)
}

output "staging_db_username" {
  value = one(aws_rds_cluster.staging[*].master_username)
}

output "staging_db_password" {
  value     = one(random_password.staging_db[*].result)
  sensitive = true
}
