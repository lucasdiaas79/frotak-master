#!/usr/bin/env bash
# Publica uma versao do Master, do TMS e do App Motorista a partir de um pacote do codigo.
# Uso: ./deploy-app.sh ARQUIVO.tar.gz NOME_DA_VERSAO
# Para voltar atras: ln -sfn /opt/frotak/releases/ANTERIOR /opt/frotak/current
#                    systemctl restart frotak-app@master frotak-app@tms frotak-app@motorista
set -euo pipefail

archive="${1:?informe o pacote do codigo}"
release="${2:?informe o nome da versao}"
build_dir="/var/lib/frotak-app/build/${release}"
release_dir="/opt/frotak/releases/${release}"

rm -rf "$build_dir"
install -d -o frotak -g frotak "$build_dir"
tar -xzf "$archive" -C "$build_dir"
chown -R frotak:frotak "$build_dir"

# O build roda sem privilegio: scripts de dependencia nao precisam de root.
build_app() {
  local dir="$1"
  runuser -u frotak -- env -i PATH="$PATH" HOME=/var/lib/frotak-app NITRO_PRESET=node-server \
    bash -c "set -a; . /etc/frotak/build.env; set +a; cd '$dir' && npm ci --prefer-offline --no-audit --no-fund --loglevel=error && npm run build"
}
# Cada app tem a propria pasta no pacote: frotak-central (Master), frotak-tms (cliente) e
# frotak-motorista (App Motorista, em <cliente>/app-motorista).
echo "construindo Master"
build_app "$build_dir/frotak-central" > /var/lib/frotak-app/build-master.log 2>&1 || { tail -25 /var/lib/frotak-app/build-master.log; exit 1; }
echo "construindo TMS"
build_app "$build_dir/frotak-tms" > /var/lib/frotak-app/build-tms.log 2>&1 || { tail -25 /var/lib/frotak-app/build-tms.log; exit 1; }
echo "construindo App Motorista"
build_app "$build_dir/frotak-motorista" > /var/lib/frotak-app/build-motorista.log 2>&1 || { tail -25 /var/lib/frotak-app/build-motorista.log; exit 1; }

rm -rf "$release_dir"
install -d "$release_dir"
cp -a "$build_dir/frotak-central/.output" "$release_dir/master"
cp -a "$build_dir/frotak-tms/.output" "$release_dir/tms"
cp -a "$build_dir/frotak-motorista/.output" "$release_dir/motorista"
chown -R root:root "$release_dir"
chmod -R a+rX "$release_dir"
rm -rf "$build_dir"

# Servidor que veio antes do App Motorista: cria o endereco interno dele (o install.sh tambem cria).
if [ ! -f /etc/frotak/motorista.env ]; then
  printf 'HOST=127.0.0.1\nPORT=3003\n' > /etc/frotak/motorista.env
  chmod 644 /etc/frotak/motorista.env
fi

# Servidor que veio antes da Onda 2 do SmartFlow: cria a chave das credenciais fiscais uma vez e
# poe a mesma no Master e no TMS (o install.sh tambem cria). Nunca troca uma chave que ja existe:
# sem ela, os tokens e certificados gravados nao abrem mais (docs/smartflow D29).
if [ ! -s /etc/frotak/smartflow.env ]; then
  (umask 077 && echo "SMARTFLOW_SECRETS_KEY=$(openssl rand -base64 32)" > /etc/frotak/smartflow.env)
fi
chmod 600 /etc/frotak/smartflow.env
for app in master tms; do
  env_file="/etc/frotak/${app}.env"
  if ! grep -q '^SMARTFLOW_SECRETS_KEY=' "$env_file"; then
    [ -s "$env_file" ] && [ -n "$(tail -c 1 "$env_file")" ] && echo >> "$env_file"
    cat /etc/frotak/smartflow.env >> "$env_file"
  fi
done

ln -sfn "$release_dir" /opt/frotak/current
systemctl enable frotak-app@master frotak-app@tms frotak-app@motorista >/dev/null 2>&1
systemctl restart frotak-app@master frotak-app@tms frotak-app@motorista

check() {
  local name="$1" port="$2" path="$3"
  for _ in $(seq 1 30); do
    code="$(curl -s -o /dev/null -m 5 -w '%{http_code}' "http://127.0.0.1:${port}${path}" || true)"
    case "$code" in
      2*|3*) echo "$name respondeu HTTP $code"; return 0 ;;
    esac
    sleep 1
  done
  echo "$name nao respondeu (ultimo HTTP: $code)" >&2
  journalctl -u "frotak-app@${name}" -n 20 --no-pager >&2
  return 1
}
check master 3001 /login
check tms 3002 /__frotak/health
check motorista 3003 /app-motorista/

# Mantem as 3 versoes mais recentes para poder voltar atras.
ls -1dt /opt/frotak/releases/* | tail -n +4 | xargs -r rm -rf
echo "versao ${release} no ar"
