variable "aws_region" {
  type    = string
  default = "ap-northeast-1"
}

variable "name" {
  description = "リソース名の接頭辞"
  type        = string
  default     = "tracker"
}

# ---- 既存のネットワーク（今の本番と同じ VPC を使う）----

variable "vpc_id" {
  type = string
}

variable "app_subnets" {
  description = <<-EOT
    Fargate のタスク専用に作るパブリックサブネット。AZ ごとに CIDR を指定する（2 つ以上、VPC の空いている範囲）。
    例: { "ap-northeast-1a" = "10.0.10.0/24", "ap-northeast-1c" = "10.0.11.0/24" }
  EOT
  type        = map(string)

  validation {
    condition     = length(var.app_subnets) >= 2
    error_message = "異なる AZ に 2 つ以上指定する"
  }
}

variable "internet_route_table_id" {
  description = "インターネットゲートウェイへの経路を持つ既存のルートテーブル。app_subnets をこれに関連付ける"
  type        = string
}

variable "private_subnet_ids" {
  description = "Valkey を置くプライベートサブネット（異なる AZ に 2 つ以上）。Aurora と同じものでよい"
  type        = list(string)
}

# ---- アプリ ----

variable "app_host" {
  description = "公開するホスト名。検証中は tracker-next.rtain.jp、切り替え後は tracker.rtain.jp"
  type        = string
}

variable "paypal_test" {
  description = "PayPal のサンドボックスを使うか。検証中は true"
  type        = bool
  default     = true
}

variable "email_url" {
  description = "メールの送信先（django-environ の EMAIL_URL 形式）。検証中は本物の寄付者に届かないよう consolemail:// のままにする"
  type        = string
  default     = "consolemail://"
  sensitive   = true
}

variable "default_from_email" {
  type = string
}

variable "task_cpu" {
  type    = number
  default = 512
}

variable "task_memory" {
  type    = number
  default = 1024
}

# ---- DB ----

variable "database" {
  description = <<-EOT
    アプリがつなぐ DB。"staging" なら下の staging_snapshot_identifier から復元した検証用クラスター、
    "production" なら production_db_* で指定した本番の Aurora
  EOT
  type        = string
  default     = "staging"

  validation {
    condition     = contains(["staging", "production"], var.database)
    error_message = "database は staging か production のどちらか"
  }
}

variable "staging_snapshot_identifier" {
  description = "検証用クラスターの復元元にする、本番 Aurora のスナップショット。null にすると検証用クラスターを削除する"
  type        = string
  default     = null
}

variable "staging_instance_class" {
  type    = string
  default = "db.t4g.medium"
}

variable "db_subnet_group_name" {
  description = "本番の Aurora と同じ DB サブネットグループ"
  type        = string
}

variable "db_admin_security_group_ids" {
  description = "検証用クラスターに 5432 で入れるようにする SG（fixes.sql を流す踏み台など）"
  type        = list(string)
  default     = []
}

variable "production_db_host" {
  description = "本番の Aurora のクラスターエンドポイント（database = production のとき）"
  type        = string
  default     = null
}

variable "production_db_secret_arn" {
  description = "本番の Aurora の username / password が入ったシークレットの ARN（database = production のとき）"
  type        = string
  default     = null
}

variable "production_db_security_group_id" {
  description = "本番の Aurora の SG。指定すると、タスクからの 5432 を許可するルールを足す"
  type        = string
  default     = null
}

# ---- GitHub Actions ----

variable "github_repository" {
  type    = string
  default = "RTAinJapan/donation-tracker-deployment"
}

variable "github_environment" {
  type    = string
  default = "production"
}

variable "create_github_oidc_provider" {
  description = "このアカウントに GitHub の OIDC プロバイダーがまだ無ければ true"
  type        = bool
  default     = true
}

# ---- Cloudflare ----

variable "cloudflare_account_id" {
  type = string
}

variable "cloudflare_zone_id" {
  description = "rtain.jp のゾーン ID"
  type        = string
}
