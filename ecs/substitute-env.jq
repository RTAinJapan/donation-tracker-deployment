# タスク定義の文字列に書いた ${NAME} を、同じ名前の環境変数の値に置き換える。
# 環境変数が無ければエラーにして、空のまま登録されるのを防ぐ
walk(
  if type == "string" then
    gsub("\\$\\{(?<v>[A-Z_]+)\\}"; $ENV[.v] // error("environment variable \(.v) is not set"))
  else . end
)
