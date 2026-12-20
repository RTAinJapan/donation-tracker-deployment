# ---- Fargate のタスク専用のパブリックサブネット ----
# タスクにパブリック IP を付け、NAT を使わずに ECR などへ出る

resource "aws_subnet" "app" {
  for_each = var.app_subnets

  vpc_id                  = var.vpc_id
  availability_zone       = each.key
  cidr_block              = each.value
  map_public_ip_on_launch = false

  tags = {
    Name = "${var.name}-app-${substr(each.key, -2, 2)}"
  }
}

resource "aws_route_table_association" "app" {
  for_each = aws_subnet.app

  subnet_id      = each.value.id
  route_table_id = var.internet_route_table_id
}

locals {
  app_subnet_ids = [for s in aws_subnet.app : s.id]
}

# タスク用。受信は ALB からの 8000 番だけ（alb.tf）
resource "aws_security_group" "app" {
  name        = "${var.name}-app"
  description = "donation tracker ECS tasks"
  vpc_id      = var.vpc_id
}

resource "aws_vpc_security_group_egress_rule" "app_all" {
  security_group_id = aws_security_group.app.id
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
}

# ---- Valkey（Channels のレイヤー）----

resource "aws_security_group" "valkey" {
  name        = "${var.name}-valkey"
  description = "donation tracker Valkey"
  vpc_id      = var.vpc_id
}

resource "aws_vpc_security_group_ingress_rule" "valkey_from_app" {
  security_group_id            = aws_security_group.valkey.id
  referenced_security_group_id = aws_security_group.app.id
  ip_protocol                  = "tcp"
  from_port                    = 6379
  to_port                      = 6379
}

# Serverless（クラスターモード）は使わない。channels-redis の Lua スクリプトが
# キーを ARGV で渡すため、Serverless では受信のたびにエラーになり WebSocket が切れる。
resource "aws_elasticache_subnet_group" "valkey" {
  name       = "${var.name}-valkey"
  subnet_ids = var.private_subnet_ids
}

resource "aws_elasticache_replication_group" "valkey" {
  replication_group_id       = "${var.name}-valkey"
  description                = "donation tracker Channels layer"
  engine                     = "valkey"
  engine_version             = "8.0"
  parameter_group_name       = "default.valkey8"
  node_type                  = var.valkey_node_type
  num_cache_clusters         = 1
  port                       = 6379
  subnet_group_name          = aws_elasticache_subnet_group.valkey.name
  security_group_ids         = [aws_security_group.valkey.id]
  transit_encryption_enabled = true
  at_rest_encryption_enabled = true
  apply_immediately          = true
}

# ---- 本番の RDS にタスクから入れるようにする（切り替えのとき）----

resource "aws_vpc_security_group_ingress_rule" "production_db_from_app" {
  count = var.production_db_security_group_id != null ? 1 : 0

  security_group_id            = var.production_db_security_group_id
  referenced_security_group_id = aws_security_group.app.id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
  description                  = "donation tracker ECS tasks"
}
