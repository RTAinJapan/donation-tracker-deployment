# ---- Fargate のタスク専用のパブリックサブネット ----
# タスクにパブリック IP を付け、NAT を使わずに ECR と Cloudflare へ出る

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

# タスク用。受信ルールは無し（cloudflared から外向きに接続するだけ）
resource "aws_security_group" "app" {
  name        = "${var.name}-app"
  description = "donation tracker ECS tasks (no inbound)"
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

resource "aws_elasticache_serverless_cache" "valkey" {
  name                 = var.name
  engine               = "valkey"
  major_engine_version = "8"
  subnet_ids           = var.private_subnet_ids
  security_group_ids   = [aws_security_group.valkey.id]

  cache_usage_limits {
    data_storage {
      maximum = 1
      unit    = "GB"
    }
  }
}

# ---- 本番の Aurora にタスクから入れるようにする（切り替えのとき）----

resource "aws_vpc_security_group_ingress_rule" "production_db_from_app" {
  count = var.production_db_security_group_id != null ? 1 : 0

  security_group_id            = var.production_db_security_group_id
  referenced_security_group_id = aws_security_group.app.id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
  description                  = "donation tracker ECS tasks"
}
