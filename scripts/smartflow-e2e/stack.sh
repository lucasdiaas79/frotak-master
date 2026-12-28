#!/usr/bin/env bash
# Banco local descartavel do SmartFlow: projeto Supabase "frotak-sf", portas 575xx, separado
# do frota-master (que nunca deve ser resetado).
#
#   stack.sh init       cria a pasta da pilha a partir de supabase/config.toml
#   stack.sh start      sobe os conteineres
#   stack.sh reset      recria o banco com todas as migrations do repositorio e a carga de teste
#   stack.sh sql ARQ    roda um arquivo SQL (para no primeiro erro)
#   stack.sh test-sql   roda os testes de supabase/tests que terminam em rollback
#   stack.sh stop       para os conteineres
#
# Variaveis: SMARTFLOW_STACK_DIR (padrao ../smartflow-qa/stack, fora do Git) e SUPABASE_CLI.
set -euo pipefail

repo="$(cd "$(dirname "$0")/../.." && pwd)"
dir="${SMARTFLOW_STACK_DIR:-$(cd "$repo/.." && pwd)/smartflow-qa/stack}"
supabase="${SUPABASE_CLI:-supabase}"
container="supabase_db_frotak-sf"

run_sql() {
  docker exec -i -e PGOPTIONS='-c client_min_messages=warning' "$container" \
    psql -v ON_ERROR_STOP=1 -q -X -U postgres -d postgres -f - < "$1"
}

case "${1:-}" in
  init)
    mkdir -p "$dir/supabase"
    tr -d '\r' < "$repo/supabase/config.toml" | sed \
      -e 's/^project_id = .*/project_id = "frotak-sf"/' \
      -e 's/^port = 54321$/port = 57521/' \
      -e 's/^port = 54322$/port = 57522/' \
      -e 's/^shadow_port = 54320$/shadow_port = 57520/' \
      -e 's/^port = 54329$/port = 57529/' \
      -e 's/^port = 54323$/port = 57523/' \
      -e 's/^port = 54324$/port = 57524/' \
      -e 's/^port = 54327$/port = 57527/' \
      -e 's/^inspector_port = 8083$/inspector_port = 57583/' \
      -e 's/^# auto_expose_new_tables = true$/auto_expose_new_tables = true/' \
      -e '/^\[studio\]/,/^\[/ s/^enabled = true$/enabled = false/' \
      -e '/^\[edge_runtime\]/,/^\[/ s/^enabled = true$/enabled = false/' \
      -e '/^\[analytics\]/,/^\[/ s/^enabled = true$/enabled = false/' \
      > "$dir/supabase/config.toml"
    echo "pilha em $dir"
    ;;
  start)
    (cd "$dir" && "$supabase" start)
    ;;
  reset)
    rm -rf "$dir/supabase/migrations"
    mkdir -p "$dir/supabase/migrations"
    cp "$repo"/supabase/migrations/*.sql "$dir/supabase/migrations/"
    (cd "$dir" && "$supabase" db reset --local)
    run_sql "$repo/scripts/smartflow-e2e/seed-base.sql"
    echo "banco recriado com a carga de teste"
    ;;
  sql)
    run_sql "$2"
    ;;
  test-sql)
    failed=0
    for file in "$repo"/supabase/tests/*.sql; do
      if [ "$(grep -v '^[[:space:]]*$' "$file" | tail -1 | tr -d '\r')" != "rollback;" ]; then
        echo "PULA  $(basename "$file") (nao termina em rollback)"
        continue
      fi
      if output="$(run_sql "$file" 2>&1)"; then
        echo "OK    $(basename "$file")"
      else
        failed=1
        echo "FALHA $(basename "$file"): $(printf '%s\n' "$output" | grep -m1 'ERROR')"
      fi
    done
    exit "$failed"
    ;;
  stop)
    (cd "$dir" && "$supabase" stop)
    ;;
  *)
    sed -n '2,12p' "$0"
    exit 2
    ;;
esac
