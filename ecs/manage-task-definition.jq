# サービス用のタスク定義から、manage.py を1回だけ実行するためのタスク定義を作る。
# cloudflared を外し（トラフィックを受けないようにする）、ヘルスチェックとポートも外す
.family = "tracker-manage"
| .containerDefinitions |= (
    map(select(.name == "app"))
    | map(
        del(.portMappings, .healthCheck)
        | .command = ["python", "manage.py", "migrate", "--noinput"]
        | .logConfiguration.options["awslogs-stream-prefix"] = "manage"
      )
  )
