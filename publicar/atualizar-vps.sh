#!/usr/bin/env bash
# Atualiza o LVG Sistemas PDV no VPS: baixa o código, reconstrói e confere a saúde.
# Uso (na pasta do projeto): bash publicar/atualizar-vps.sh
set -euo pipefail

cd "$(dirname "$0")/.."

echo "==> Baixando a versão nova (git pull)"
git pull --ff-only

echo "==> Reconstruindo e subindo (docker compose up)"
docker compose up -d --build

echo "==> Esperando o sistema ficar saudável (até 60 s)"
id="$(docker compose ps -q pdv)"
estado="starting"
for _ in $(seq 1 30); do
  estado="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}sem-healthcheck{{end}}' "$id")"
  [ "$estado" = "healthy" ] && break
  sleep 2
done

if [ "$estado" != "healthy" ]; then
  echo "ERRO: o sistema não ficou saudável (estado: $estado). Últimas linhas do log:" >&2
  docker compose logs --tail 30 pdv >&2
  exit 1
fi

echo "==> Versão no ar:"
docker compose exec -T pdv node -p "require('./package.json').version"
docker compose exec -T pdv node -e "
require('http').get({host:'127.0.0.1',port:3000,path:'/api/saude',headers:{Host:process.env.DEMO_APELIDO+'.'+process.env.SAAS_DOMINIO}},r=>{
  let d='';r.on('data',c=>d+=c);r.on('end',()=>{console.log(d);process.exit(r.statusCode===200?0:1)});
}).on('error',e=>{console.error(e.message);process.exit(1)})"
echo
echo "Pronto."
