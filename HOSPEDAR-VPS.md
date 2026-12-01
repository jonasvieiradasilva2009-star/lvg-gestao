# Hospedar o LVG Sistemas PDV em um VPS (Docker + Cloudflare Tunnel)

Este guia coloca o sistema em um servidor na internet (VPS), no **modo SaaS**: uma **loja de demonstração** aberta para quem quiser testar e, depois, as lojas dos seus clientes, cada uma no seu endereço (`apelido.seudominio.com.br`).

- O servidor **não abre nenhuma porta** para a internet. Quem recebe o público é o Cloudflare Tunnel, que já entrega o HTTPS.
- Tudo roda em dois contêineres Docker: o sistema (`pdv`) e o túnel (`cloudflared`).
- Quem acessar `https://seudominio.com.br` cai direto na loja de demonstração.

Nos exemplos, troque `seudominio.com.br` pelo seu domínio e `SEU-USUARIO` pelo usuário que você criar no servidor.

> **Tokens e chaves são senhas.** Não mande por WhatsApp ou e-mail, não coloque em print e nunca envie para o GitHub.

---

## Passo 1: contratar o VPS

Peça um servidor com:

| Item | Valor |
|---|---|
| Sistema | **Ubuntu 24.04 LTS** |
| Processador | 1 vCPU |
| Memória | 1 a 2 GB |
| Disco | 20 GB ou mais |

Provedores que servem (confira o preço atual): Hetzner, DigitalOcean, Vultr, Contabo, Hostinger, Locaweb. Prefira um que tenha **backup/snapshot** do servidor.

Ao contratar, anote o **IP** do servidor e a senha de `root` (ou cadastre a sua chave SSH, se o provedor pedir).

---

## Passo 2: acessar por SSH e criar um usuário comum

No Windows 10/11, abra o **PowerShell**. No Mac ou Linux, abra o Terminal.

```bash
ssh root@IP-DO-SERVIDOR
```

Já dentro do servidor, crie um usuário que não seja `root` e dê a ele o direito de usar `sudo`:

```bash
adduser SEU-USUARIO
usermod -aG sudo SEU-USUARIO
rsync --archive --chown=SEU-USUARIO:SEU-USUARIO ~/.ssh /home/SEU-USUARIO
```

O `rsync` copia a chave SSH do `root` para o novo usuário, para você conseguir entrar com ele se tiver cadastrado uma chave no provedor (muitos provedores desligam o login por senha nesse caso). Se você entrou no `root` só com senha, não existe a pasta `~/.ssh`: o comando apenas avisa isso e o login por senha do novo usuário funciona normalmente.

Escolha uma senha forte. Saia (`exit`) e entre de novo com o novo usuário:

```bash
ssh SEU-USUARIO@IP-DO-SERVIDOR
```

Atualize o sistema do servidor:

```bash
sudo apt update && sudo apt -y upgrade
```

---

## Passo 3: instalar o Docker

Use o script oficial do Docker:

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
```

Saia e entre de novo (`exit` e `ssh ...`) para o grupo valer. Teste:

```bash
docker --version
docker compose version
```

Os dois comandos devem mostrar uma versão.

---

## Passo 4: baixar o código do GitHub

O repositório é **privado**, então o servidor precisa de uma **chave de acesso somente leitura** (*deploy key*). Ela é criada no próprio servidor e nunca sai dele.

1. Crie a chave (aperte Enter nas perguntas, sem senha):
   ```bash
   ssh-keygen -t ed25519 -C "vps-pdv" -f ~/.ssh/id_ed25519
   cat ~/.ssh/id_ed25519.pub
   ```
2. Copie o texto que aparece (começa com `ssh-ed25519`). É a chave **pública**; a privada fica no servidor.
3. No GitHub, abra o repositório → **Settings** → **Deploy keys** → **Add deploy key**. Dê o nome `vps-pdv`, cole a chave e **deixe "Allow write access" desmarcado**. Salve.
4. Baixe o código:
   ```bash
   git clone git@github.com:jonasvieiradasilva2009-star/lvg-gestao.git
   cd lvg-gestao
   ```
   Na primeira vez, o Git pergunta se confia no GitHub: digite `yes`.

> Se o repositório for **público**, pule os itens 1 a 3 e use `git clone https://github.com/jonasvieiradasilva2009-star/lvg-gestao.git`.

---

## Passo 5: colocar o domínio no Cloudflare

1. Crie uma conta gratuita em https://dash.cloudflare.com.
2. Clique em **Adicionar um domínio**, digite `seudominio.com.br` e escolha o plano **Free**.
3. O Cloudflare mostra **dois servidores DNS** (algo como `xxx.ns.cloudflare.com`).
4. No site onde o domínio foi registrado (para `.com.br`, o **Registro.br** → domínio → DNS → "Alterar servidores DNS"), troque os servidores pelos dois do Cloudflare.
5. Espere o Cloudflare avisar que o domínio está **Ativo**. Leva de minutos a algumas horas.

> Se o domínio já tiver site ou e-mail, o Cloudflare importa os registros existentes. Confira se eles aparecem antes de trocar os servidores.

---

## Passo 6: criar o túnel

1. No Cloudflare, abra **Zero Trust** (menu da esquerda). Na primeira vez, ele pede um nome para a equipe e o plano **Free**.
2. Vá em **Networks → Tunnels** → **Create a tunnel** → **Cloudflared**. Dê o nome `pdv-vps`.
3. Em **Choose your environment**, escolha **Docker**. Aparece um comando parecido com `docker run cloudflare/cloudflared ... --token eyJhIjoi...`.
4. **Copie só o token**, o código longo depois de `--token`. Guarde por enquanto. **Não rode esse comando**: o túnel vai subir pelo `docker-compose.yml`.
5. **Se o domínio já existia** (o Cloudflare importou registros dele no passo 5), vá antes em **DNS → Records** e apague os registros `A`, `AAAA` ou `CNAME` de `@` (o domínio raiz), `www` e `*`. Se eles ficarem, o Cloudflare recusa as entradas abaixo com o erro "record already exists" (registro já existe). Não mexa nos registros de e-mail (`MX`, `TXT`).
6. Vá para a aba **Published application routes** (ou **Public Hostnames**) e crie **três** entradas, todas com o serviço `HTTP` e a URL `pdv:3000` (`pdv` é o nome do serviço do sistema na rede do Docker). No campo **URL**, digite só `pdv:3000`, sem `http://` (o tipo `HTTP` já é escolhido ao lado):

   | Subdomain | Domain | Service |
   |---|---|---|
   | `*` | `seudominio.com.br` | `http://pdv:3000` |
   | (vazio) | `seudominio.com.br` | `http://pdv:3000` |
   | `www` | `seudominio.com.br` | `http://pdv:3000` |

7. **O curinga precisa de um registro DNS.** Se o Cloudflare não criar sozinho o registro do `*`, vá em **DNS → Records → Add record**:
   - Type: `CNAME`
   - Name: `*`
   - Target: `ID-DO-TUNEL.cfargotunnel.com` (o ID aparece na página do túnel)
   - Proxy status: **Proxied** (nuvem laranja)

   Esse único registro cobre `demo.`, `painel.` e as lojas de todos os clientes. Os registros de `seudominio.com.br` e `www` são criados pelas entradas do item 6.

> O certificado HTTPS gratuito (Universal SSL) cobre `seudominio.com.br` e `*.seudominio.com.br`, mas **só um nível**: `demo.seudominio.com.br` funciona, `a.demo.seudominio.com.br` não.

---

## Passo 7: configurar e subir

No servidor, dentro da pasta `lvg-gestao`:

```bash
cp .env.exemplo .env
nano .env
```

Preencha:

| Variável | O que colocar |
|---|---|
| `SAAS_DOMINIO` | `seudominio.com.br` |
| `DEMO_APELIDO` | `demo` (a demo fica em `demo.seudominio.com.br`) |
| `DEMO_WHATSAPP` | seu WhatsApp, só dígitos, com 55 e DDD. Ex.: `5511999999999` |
| `TZ` | o fuso horário das vendas e relatórios. Deixe `America/Sao_Paulo` (horário de Brasília); em outros estados use, por exemplo, `America/Manaus` ou `America/Porto_Velho`. Sem ele o servidor gravaria tudo em UTC (3 horas adiantado). |
| `TUNNEL_TOKEN` | o token copiado no passo 6 |

Salve (`Ctrl+O`, Enter, `Ctrl+X`). O `.env` fica só no servidor e já está no `.gitignore`.

Suba tudo:

```bash
docker compose up -d --build
docker compose ps
```

Na primeira vez demora alguns minutos. Quando o `pdv` aparecer como **healthy**, abra `https://seudominio.com.br`: ele leva para `https://demo.seudominio.com.br`, a loja de demonstração (usuários `demo`/`demo` e `caixa`/`caixa`). Os dados dela voltam ao início todo dia às 4h (horário de Brasília).

Confira se o horário do sistema está certo (deve mostrar a hora local e `GMT-0300` para São Paulo):

```bash
docker compose exec pdv node -e "console.log(new Date().toString())"
```

Para ver o que o sistema está dizendo: `docker compose logs -f pdv` (saia com `Ctrl+C`).

---

## Passo 8: criar o operador do painel

O painel (`https://painel.seudominio.com.br`) é onde você cria as lojas dos clientes. Crie o seu acesso:

```bash
docker compose exec pdv npm run painel:operador -- --email voce@seudominio.com.br --nome "Seu nome"
```

O comando mostra uma **senha temporária, uma única vez**. Anote. A troca da senha é obrigatória no primeiro acesso.

**Criar a loja de um cliente:** entre em `https://painel.seudominio.com.br`, clique em **Nova loja** e preencha razão social, nome fantasia, CNPJ, apelido do endereço e nome e login do administrador. A loja abre em `https://apelido.seudominio.com.br`. No painel você também suspende e reativa lojas, gera nova senha do administrador e baixa o backup de cada uma. A loja de demonstração é gerenciada sozinha e o painel não deixa mexer nela.

---

## Passo 9: proteger o painel com o Cloudflare Access

O painel controla **todas** as lojas. Além da senha, deixe só o seu e-mail entrar:

1. No Cloudflare, **Zero Trust → Access → Applications → Add an application → Self-hosted**.
2. Application domain: `painel.seudominio.com.br`.
3. Crie uma política (**Allow**) que inclua **somente o e-mail da equipe**. Se mais alguém trabalhar com você, acrescente o e-mail dela.
4. Salve e teste: ao abrir o painel, o Cloudflare pede o seu e-mail e envia um código.

O plano gratuito atende.

---

## Passo 10: atualizar o sistema

Quando sair uma versão nova, no servidor, dentro da pasta `lvg-gestao`:

```bash
bash publicar/atualizar-vps.sh
```

O script baixa o código (`git pull`), reconstrói e sobe os contêineres, espera o sistema ficar saudável (até 90 segundos) e mostra a versão. Se algo falhar, ele para com uma mensagem de erro e as últimas linhas do log. Os dados ficam no volume `dados` e **não se perdem** na atualização.

---

## Passo 11: backups para fora do servidor (opcional, mas recomendado)

O sistema faz uma cópia por dia de cada loja e do banco central, mas **elas ficam no mesmo servidor**. Se o servidor se perder, as cópias se perdem junto. Duas formas de proteger:

**A) Pelo painel (manual):** em `painel.seudominio.com.br`, use **Backup** na loja do cliente e guarde o arquivo no seu computador ou no Drive.

**B) Automático com `rclone` para o Google Drive (opcional):**

1. Instale e configure o `rclone`. No assistente, escolha `drive` e dê o nome `gdrive`:
   ```bash
   sudo apt install -y unzip
   sudo -v ; curl https://rclone.org/install.sh | sudo bash
   rclone config
   ```
   Como o servidor não tem navegador, o assistente ensina a autorizar pelo seu computador (responda `n` à pergunta sobre abrir o navegador).
2. Crie o script `~/backup-pdv.sh`:
   ```bash
   #!/usr/bin/env bash
   set -euo pipefail
   umask 077  # o arquivo de backup tem os dados das lojas: só o seu usuário lê
   cd ~/lvg-gestao
   arquivo="/tmp/pdv-dados-$(date +%F).tar.gz"
   docker compose exec -T pdv tar czf - -C /app/data . > "$arquivo"
   rclone copy "$arquivo" gdrive:Backup-PDV
   rm -f "$arquivo"
   rclone delete gdrive:Backup-PDV --min-age 30d
   ```
3. Dê permissão e teste uma vez:
   ```bash
   chmod +x ~/backup-pdv.sh
   ~/backup-pdv.sh
   ```
4. Agende todo dia às 5h (`crontab -e`, e acrescente a linha):
   ```
   0 5 * * * /home/SEU-USUARIO/backup-pdv.sh >> /home/SEU-USUARIO/backup-pdv.log 2>&1
   ```

O arquivo tem as cópias diárias já prontas dentro dele (`lojas/<id>/backups/` e `backups-central/`). Para restaurar, use **sempre essas cópias diárias** da pasta `backups/`, nunca o `pdv.db` que também vem no arquivo: ele foi copiado com o sistema em funcionamento e pode estar incompleto. Veja "Restaurar um backup (SaaS)" no `README.md`.

---

## Proteção extra para a demo (opcional)

A demo é aberta ao público. O sistema já limita o tamanho dela (acima de 50 MB os visitantes ainda entram e consultam, mas as alterações são recusadas até a recriação das 4h) e não guarda backup dela. Se quiser ir além, crie no Cloudflare uma regra gratuita de limite de requisições (**Security → WAF → Rate limiting rules**) para `demo.seudominio.com.br`, por exemplo bloqueando por 10 segundos quem passar de 100 requisições em 10 segundos.

---

## Como divulgar

- Mande o endereço `https://seudominio.com.br`: ele leva o cliente direto para a demonstração, com o login já à vista e o botão **Entrar na demonstração**.
- A faixa no topo da demo tem o link para o seu WhatsApp (`DEMO_WHATSAPP`).
- Quando o cliente fechar, crie a loja dele pelo painel (passo 8) e envie o endereço e o login do administrador.

---

## Problemas comuns

| Problema | O que fazer |
|---|---|
| `docker compose up` reclama de "defina SAAS_DOMINIO" (ou `TUNNEL_TOKEN`) | O arquivo `.env` não existe ou está incompleto. Rode `cp .env.exemplo .env` na pasta `lvg-gestao` e preencha. |
| `permission denied` ao usar o `docker` | Você não saiu e entrou de novo depois do `usermod -aG docker`. Saia do SSH e entre outra vez. |
| `ssh SEU-USUARIO@IP` dá `Permission denied (publickey)` | O provedor desligou o login por senha e a chave SSH não foi copiada para o novo usuário. Entre como `root` (`ssh root@IP`) e rode `rsync --archive --chown=SEU-USUARIO:SEU-USUARIO ~/.ssh /home/SEU-USUARIO`. Depois tente de novo. |
| `git clone` dá `Permission denied (publickey)` | A deploy key não foi cadastrada, ou foi colada errada. Confira no GitHub (Settings → Deploy keys) e teste com `ssh -T git@github.com`. |
| O site mostra erro 1033 ou 502 do Cloudflare | O túnel não está de pé ou o sistema caiu. Veja `docker compose ps` e `docker compose logs --tail 50 cloudflared pdv`. |
| `demo.seudominio.com.br` não abre ("não foi possível encontrar") | Falta o registro DNS `*` apontando para o túnel (passo 6, item 7), ou o domínio ainda não está **Ativo** no Cloudflare. |
| Erro de certificado em `algo.demo.seudominio.com.br` | O certificado gratuito cobre só um nível. Use apenas `apelido.seudominio.com.br`. |
| `seudominio.com.br` ou `www` dá 404 ou abre o site antigo | Falta a entrada do túnel para esse endereço (passo 6, item 6), ou ainda existe um registro DNS antigo (`A`/`CNAME`) de `@` ou `www` no Cloudflare: apague-o (passo 6, item 5) e crie a entrada de novo. |
| Ao criar a entrada do túnel aparece "record already exists" | Há um registro DNS antigo com o mesmo nome. Apague-o em **DNS → Records** (passo 6, item 5) e tente de novo. |
| O `pdv` não sobe e o log diz "DEMO_APELIDO inválido" | O apelido da demo precisa ter de 3 a 30 letras minúsculas, números ou hífen e não pode ser reservado (`www`, `painel`, `api`, `admin`, `app`, `static`, `mail`). Corrija no `.env` e rode `docker compose up -d`. |
| As vendas aparecem com 3 horas de diferença | Falta o `TZ` no `.env` (ou o valor está errado). Confira com o comando do passo 7 e rode `docker compose up -d`. |
| O `pdv` fica `unhealthy` | Veja `docker compose logs --tail 50 pdv`. Confira se `SAAS_DOMINIO` e `DEMO_APELIDO` no `.env` estão corretos. |
| Esqueci a senha do painel | Crie outro operador com o comando do passo 8, usando outro e-mail. |
| Mudei o `.env` e nada mudou | Rode `docker compose up -d` de novo: ele recria os contêineres com os valores novos. |
| Quero ver ou parar tudo | `docker compose ps`, `docker compose logs -f pdv` e `docker compose down` (os dados continuam no volume `dados`). |
