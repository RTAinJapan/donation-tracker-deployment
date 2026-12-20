# GitHub の環境（production / test）に登録する変数。README の手順で gh コマンドからまとめて登録できる
output "github_variables" {
  value = {
    APP_NAME            = var.name
    AWS_REGION          = var.aws_region
    AWS_ACCOUNT_ID      = local.account_id
    AWS_DEPLOY_ROLE_ARN = aws_iam_role.github_deploy.arn
    ECR_REPOSITORY      = aws_ecr_repository.app.name
    ECS_CLUSTER         = aws_ecs_cluster.this.name
    ECS_SERVICE         = aws_ecs_service.app.name
    ECS_SUBNETS         = join(",", local.app_subnet_ids)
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

# XServer の DNS に追加するレコード。証明書だけを先に作った段階でも出るよう、2 つに分けている

output "acm_validation_records" {
  description = "証明書の検証用に XServer に追加する CNAME"
  value = [for o in aws_acm_certificate.app.domain_validation_options : {
    name  = o.resource_record_name
    type  = o.resource_record_type
    value = o.resource_record_value
  }]
}

output "app_dns_record" {
  description = "サイト本体のために XServer に追加する CNAME（ALB 向け）"
  value = {
    name  = "${var.app_host}."
    type  = "CNAME"
    value = "${aws_lb.app.dns_name}."
  }
}

output "db_endpoint" {
  description = "fixes.sql を流す先（このアプリの DB）"
  value       = one(aws_db_instance.app[*].address)
}

output "db_name" {
  value = one(aws_db_instance.app[*].db_name)
}

output "db_username" {
  value = one(aws_db_instance.app[*].username)
}

output "db_password" {
  value     = one(random_password.db[*].result)
  sensitive = true
}
