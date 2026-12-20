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
  description = "Valkey を置くプライベートサブネット（異なる AZ に 2 つ以上）。本番の RDS と同じものでよい"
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
  description = "メールの送信先（django-environ の EMAIL_URL 形式）。メール機能は使わないので consolemail://（送らずログに出す）のまま"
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
    アプリが使う DB の種類。どちらも db_snapshot_identifier から復元して作る。
    "staging" は検証用（tracker-staging）、"production" は本番用（tracker-production。削除保護とバックアップあり）。
    切り替えると DB は作り直される
  EOT
  type        = string
  default     = "staging"

  validation {
    condition     = contains(["staging", "production"], var.database)
    error_message = "database は staging か production のどちらか"
  }
}

variable "db_snapshot_identifier" {
  description = "DB の復元元にするスナップショット。作ったあとに変えても DB は作り直されない。null にすると DB を削除する"
  type        = string
  default     = null
}

variable "db_instance_class" {
  description = "DB のインスタンスクラス。本番は旧 RDS と同じものにする"
  type        = string
  default     = "db.t4g.micro"
}

variable "db_subnet_group_name" {
  description = "本番の RDS と同じ DB サブネットグループ"
  type        = string
}

variable "db_admin_security_group_ids" {
  description = "DB に 5432 で入れるようにする SG（fixes.sql を流す踏み台など）"
  type        = list(string)
  default     = []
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

variable "valkey_node_type" {
  description = "Channels 用 Valkey のノードタイプ"
  type        = string
  default     = "cache.t4g.micro"
}
