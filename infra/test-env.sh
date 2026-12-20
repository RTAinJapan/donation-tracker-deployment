#!/usr/bin/env bash
# テスト環境用の terraform。本番とは別の state（backend-test.hcl）と変数（test.tfvars）を必ず使う。
#
#   ./test-env.sh init
#   ./test-env.sh plan
#   ./test-env.sh apply
#   ./test-env.sh output -json github_variables
#
# 作業用ディレクトリも .terraform-test に分けるので、ふつうの `terraform ...`（本番）とは混ざらない。
set -euo pipefail
cd "$(dirname "$0")"

export TF_DATA_DIR=.terraform-test

for f in backend-test.hcl test.tfvars; do
  if [ ! -f "$f" ]; then
    echo "$f がありません。$f.example をコピーして値を入れてください" >&2
    exit 1
  fi
done

hcl_value() { sed -nE "s/^[[:space:]]*$2[[:space:]]*=[[:space:]]*\"?([^\"#]*)\"?.*/\1/p" "$1" | head -n1 | sed 's/[[:space:]]*$//'; }
top_keys() { sed -nE 's/^([a-z_][a-z0-9_]*)[[:space:]]*=.*/\1/p' "$1" | sort -u; }

# 本番の state を指していないか
if [ -f backend.hcl ] && [ "$(hcl_value backend.hcl key)" = "$(hcl_value backend-test.hcl key)" ]; then
  echo "backend-test.hcl の key が本番（backend.hcl）と同じです。別の key にしてください" >&2
  exit 1
fi

# 名前が本番と同じだと、本番のリソースと名前がぶつかる
name=$(hcl_value test.tfvars name)
if [ -z "$name" ] || [ "$name" = "tracker" ]; then
  echo "test.tfvars の name を本番（tracker）と違う名前にしてください（例: tracker-test）" >&2
  exit 1
fi

# terraform.tfvars（本番の値）は自動で読まれるので、test.tfvars で全部上書きされているか
if [ -f terraform.tfvars ]; then
  missing=$(comm -23 <(top_keys terraform.tfvars) <(top_keys test.tfvars))
  if [ -n "$missing" ]; then
    echo "次の変数が terraform.tfvars（本番）にあって test.tfvars にありません。本番の値が使われてしまうので、test.tfvars にも書いてください:" >&2
    echo "$missing" | sed 's/^/  /' >&2
    exit 1
  fi
fi

cmd=${1:?"使い方: ./test-env.sh init|plan|apply|destroy|output|state ..."}
shift
case "$cmd" in
  init)
    exec terraform init -reconfigure -backend-config=backend-test.hcl "$@" ;;
  plan | apply | destroy | import | refresh | console)
    exec terraform "$cmd" -var-file=test.tfvars "$@" ;;
  *)
    exec terraform "$cmd" "$@" ;;
esac
