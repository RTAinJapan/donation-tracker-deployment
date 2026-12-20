resource "aws_ecr_repository" "app" {
  name                 = var.name
  image_tag_mutability = "MUTABLE"
}

resource "aws_ecr_lifecycle_policy" "app" {
  repository = aws_ecr_repository.app.name
  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "keep the last 20 images"
      selection = {
        tagStatus   = "any"
        countType   = "imageCountMoreThan"
        countNumber = 20
      }
      action = { type = "expire" }
    }]
  })
}

resource "aws_cloudwatch_log_group" "app" {
  name              = "/ecs/${var.name}"
  retention_in_days = 30
}

resource "aws_ecs_cluster" "this" {
  name = var.name
}

# サービスを作るための最初のタスク定義。デプロイのワークフローと同じ ecs/task-definition.json から作る。
# 以降のリビジョンはワークフローが登録するので、Terraform はサービスのタスク定義を追いかけない
locals {
  task_definition = jsondecode(templatefile("${path.module}/../ecs/task-definition.json", {
    APP_NAME           = var.name
    AWS_ACCOUNT_ID     = local.account_id
    AWS_REGION         = var.aws_region
    APP_HOST           = var.app_host
    PAYPAL_TEST        = tostring(var.paypal_test)
    POSTGRES_HOST      = coalesce(local.db_host, "unset")
    REDIS_URL          = local.redis_url
    DEFAULT_FROM_EMAIL = var.default_from_email
    APP_SECRET_ARN     = aws_secretsmanager_secret.app.arn
    DB_SECRET_ARN      = coalesce(local.db_secret_arn, "unset")
  }))
}

resource "aws_ecs_task_definition" "bootstrap" {
  family                   = local.task_definition.family
  network_mode             = local.task_definition.networkMode
  requires_compatibilities = local.task_definition.requiresCompatibilities
  cpu                      = var.task_cpu
  memory                   = var.task_memory
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task.arn

  runtime_platform {
    cpu_architecture        = local.task_definition.runtimePlatform.cpuArchitecture
    operating_system_family = local.task_definition.runtimePlatform.operatingSystemFamily
  }

  container_definitions = jsonencode([
    for c in local.task_definition.containerDefinitions :
    c.name == "app" ? merge(c, { image = "${aws_ecr_repository.app.repository_url}:bootstrap" }) : c
  ])

  # ワークフローが新しいリビジョンを登録しても、このリビジョンは消さずに残す
  skip_destroy = true

  lifecycle {
    ignore_changes = all
  }
}

resource "aws_ecs_service" "app" {
  name                   = var.name
  cluster                = aws_ecs_cluster.this.id
  task_definition        = aws_ecs_task_definition.bootstrap.arn
  launch_type            = "FARGATE"
  platform_version       = "LATEST"
  enable_execute_command = true
  # 最初は 0。ワークフローで最初のデプロイが済んでから 1 にする（README 参照）
  desired_count = 0

  # 新しいタスクが healthy になってから古いタスクを止める
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.app.arn
    container_name   = "app"
    container_port   = 8000
  }
  health_check_grace_period_seconds = 60

  network_configuration {
    subnets          = local.app_subnet_ids
    security_groups  = [aws_security_group.app.id]
    assign_public_ip = true
  }

  depends_on = [aws_lb_listener.https]

  lifecycle {
    # タスク定義はワークフローが、タスク数は手作業（大会期間のスケールなど）が変える
    ignore_changes = [task_definition, desired_count]
  }
}
