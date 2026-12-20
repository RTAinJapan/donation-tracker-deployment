# サービス用のタスク定義から、manage.py を1回だけ実行するためのタスク定義を作る。
# ヘルスチェックとポートを外し、コマンドを migrate にする（ALB にはつながない）
.family = "tracker-manage"
| .containerDefinitions |= (
    map(select(.name == "app"))
    | map(
        del(.portMappings, .healthCheck)
        | .command = ["python", "manage.py", "migrate", "--noinput"]
        | .logConfiguration.options["awslogs-stream-prefix"] = "manage"
      )
  )
