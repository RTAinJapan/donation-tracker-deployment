# アプリの秘密情報。ECS のタスク定義から JSON のキーごとに参照する。
# 値は terraform の state にも入るので、state のバケットは暗号化し、アクセスを絞っておく

resource "random_password" "django_secret_key" {
  length  = 64
  special = false
}

resource "aws_secretsmanager_secret" "app" {
  name = "${var.name}/app"
}

resource "aws_secretsmanager_secret_version" "app" {
  secret_id = aws_secretsmanager_secret.app.id
  secret_string = jsonencode({
    DJANGO_SECRET_KEY = random_password.django_secret_key.result
    EMAIL_URL         = var.email_url
    TUNNEL_TOKEN      = data.cloudflare_zero_trust_tunnel_cloudflared_token.tracker.token
  })
}
