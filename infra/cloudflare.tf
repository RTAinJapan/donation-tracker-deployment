# Cloudflare Tunnel。cloudflared はタスクの中でトークンだけを持って起動し、
# どのホスト名をどこへ流すかは、ここで Cloudflare 側に設定する

resource "random_bytes" "tunnel_secret" {
  length = 32
}

resource "cloudflare_zero_trust_tunnel_cloudflared" "tracker" {
  account_id    = var.cloudflare_account_id
  name          = var.name
  config_src    = "cloudflare"
  tunnel_secret = random_bytes.tunnel_secret.base64
}

data "cloudflare_zero_trust_tunnel_cloudflared_token" "tracker" {
  account_id = var.cloudflare_account_id
  tunnel_id  = cloudflare_zero_trust_tunnel_cloudflared.tracker.id
}

resource "cloudflare_zero_trust_tunnel_cloudflared_config" "tracker" {
  account_id = var.cloudflare_account_id
  tunnel_id  = cloudflare_zero_trust_tunnel_cloudflared.tracker.id

  config = {
    ingress = [
      {
        hostname = var.app_host
        # cloudflared と app は同じタスク（同じネットワーク）にいる
        service = "http://localhost:8000"
      },
      {
        service = "http_status:404"
      },
    ]
  }
}

# app_host をトンネルに向ける。切り替えで tracker.rtain.jp にするときは、
# 先に今の tracker.rtain.jp のレコード（EC2 向け）を Cloudflare で消しておく
resource "cloudflare_dns_record" "app" {
  zone_id = var.cloudflare_zone_id
  name    = var.app_host
  type    = "CNAME"
  content = "${cloudflare_zero_trust_tunnel_cloudflared.tracker.id}.cfargotunnel.com"
  proxied = true
  ttl     = 1
  comment = "donation tracker (Cloudflare Tunnel, managed by Terraform)"
}
