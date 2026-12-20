terraform {
  required_version = ">= 1.10"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.75"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.9"
    }
  }

  # state は S3 に置く。バケット名などは backend.hcl で渡す（backend.hcl.example を参照）
  backend "s3" {}
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Project   = "donation-tracker"
      ManagedBy = "terraform"
    }
  }
}
