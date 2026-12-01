# Publicar o LVG Sistemas PDV na internet com HTTPS (Cloudflare Tunnel)

O sistema e o banco de dados **continuam no computador da loja**. O Cloudflare Tunnel cria um endereço seguro (HTTPS), por exemplo `https://pdv.seudominio.com.br`, sem abrir nenhuma porta no roteador.

- **Na loja:** os caixas continuam usando `http://localhost:3000` ou `http://IP-DO-COMPUTADOR:3000`. Se a internet cair, a loja continua vendendo (só a NFC-e depende da internet).
- **Fora da loja:** o celular ou o computador de casa acessam pelo endereço HTTPS.
- **Limite:** se o computador da loja estiver desligado, o acesso de fora para.

Nos exemplos, troque `seudominio.com.br` pelo domínio da loja.

---

## Antes de começar

- [ ] Na versão 1.4 ou mais nova, o sistema obriga a trocar a senha padrão `admin123` no primeiro acesso. Faça isso e anote a nova senha em local seguro.
- [ ] Cada funcionário tem o **próprio usuário**, sem senhas compartilhadas.
- [ ] O **backup automático** aponta para uma pasta do OneDrive ou do Google Drive (Configurações → Backup).
- [ ] O computador da loja **não entra em suspensão**. No Windows: Configurações → Sistema → Energia → "Quando conectado, colocar em suspensão após" = **Nunca**. Ou, no PowerShell como administrador:
  ```powershell
  powercfg /change standby-timeout-ac 0
  ```

---

## Passo 1: o sistema inicia sozinho com o Windows

Assim ele fica ligado mesmo depois de uma queda de energia, sem precisar abrir a janela preta.

1. Feche a janela do `iniciar.bat`, se estiver aberta.
2. Na pasta do sistema, abra `publicar` e dê dois cliques em **`ligar-com-o-windows.bat`**.
3. Aceite o pedido de permissão de administrador.
4. Deve aparecer "Pronto! O LVG Sistemas PDV está rodando...".

As mensagens do servidor ficam em `data\servidor.log`. Para desfazer, use `desligar-com-o-windows.bat`.

> A partir daqui, **não use mais o `iniciar.bat`**: os dois disputariam a mesma porta.

---

## Passo 2: colocar o domínio no Cloudflare (se ainda não estiver)

1. Crie uma conta gratuita em https://dash.cloudflare.com.
2. Clique em **Adicionar um domínio**, digite `seudominio.com.br` e escolha o plano **Free**.
3. O Cloudflare mostra **dois servidores DNS** (algo como `xxx.ns.cloudflare.com`).
4. No site onde o domínio foi registrado (para `.com.br`, o **Registro.br** → domínio → DNS → "Alterar servidores DNS"), troque os servidores pelos dois do Cloudflare.
5. Espere o Cloudflare avisar que o domínio está **Ativo**. Leva de minutos a algumas horas.

> Se o domínio já tiver site ou e-mail, o Cloudflare importa os registros DNS existentes. Confira se eles aparecem antes de trocar os servidores.

---

## Passo 3: criar o túnel

1. No painel do Cloudflare, abra **Zero Trust** (no menu da esquerda). Na primeira vez, ele pede um nome para a equipe e o plano **Free**.
2. Vá em **Networks → Tunnels** (ou "Redes → Túneis") → **Create a tunnel** → **Cloudflared**.
3. Dê o nome `pdv-loja` e salve.
4. Em **Choose your environment**, escolha **Windows**. O Cloudflare mostra:
   - o link para baixar o **cloudflared** (instalador `.msi`): baixe e instale;
   - um comando como `cloudflared.exe service install eyJhIjoi...` (um código longo).
5. Abra o **PowerShell como administrador**, cole esse comando e pressione Enter. O túnel fica instalado como serviço e liga junto com o Windows.

> **Esse código é uma senha.** Não envie por WhatsApp nem por e-mail e não coloque em print.

6. De volta ao painel, o túnel aparece como **Healthy** (ou "Saudável"). Clique em **Next**.

---

## Passo 4: ligar o endereço ao sistema

Na tela **Public Hostnames** do túnel (ou **Route traffic**):

| Campo | Valor |
|---|---|
| Subdomain | `pdv` |
| Domain | `seudominio.com.br` |
| Path | (vazio) |
| Service → Type | `HTTP` |
| Service → URL | `localhost:3000` |

Salve. Em até um minuto, `https://pdv.seudominio.com.br` abre o LVG Sistemas PDV, já com HTTPS.

---

## Passo 5: conferir

1. No computador da loja, dentro da pasta `publicar`, clique com o botão direito em **`verificar.ps1`** → **Executar com o PowerShell** e informe `pdv.seudominio.com.br`. Os três itens devem ficar **[OK]**: o sistema no computador, o início com o Windows e o Cloudflare Tunnel.
2. No celular, **desligue o Wi-Fi** (use o 4G/5G), abra `https://pdv.seudominio.com.br` e entre com o seu usuário.
3. Reinicie o computador da loja e confira de novo: tudo deve voltar sozinho.

---

## Passo 6 (recomendado): proteções extras no Cloudflare

No painel do domínio (fora do Zero Trust):

- **SSL/TLS → Edge Certificates → Always Use HTTPS**: ligado.
- **Security → WAF → Rate limiting rules**: crie uma regra com o caminho `/api/auth/login`, o limite de **10 requisições por minuto** por IP e a ação **Block**. O plano Free permite uma regra. O sistema já bloqueia 5 senhas erradas seguidas; isto barra robôs antes de chegarem ao computador.

**Opcional, mais forte:** em Zero Trust → **Access → Applications**, proteja `pdv.seudominio.com.br` exigindo um código enviado ao e-mail de quem acessa de fora. Libere só os e-mails da equipe. Quem estiver na rede da loja continua entrando direto pelo IP, sem passar pelo Cloudflare.

---

## Problemas comuns

| Sintoma | O que fazer |
|---|---|
| Erro **1033** ou **502** no endereço público | O túnel não alcança o sistema. Rode `verificar.ps1`. Se "Neste computador" der erro, veja `data\servidor.log`. Se o túnel estiver parado, abra "Serviços" do Windows e inicie **Cloudflared agent**. |
| O endereço não abre (DNS) | O domínio ainda não está ativo no Cloudflare ou o hostname público não foi salvo (passo 4). |
| Funciona na loja e não fora | Confira se o computador está ligado e com internet, e se o túnel aparece **Healthy** no painel. |
| Depois de uma atualização, a tela parece antiga | Recarregue com **Ctrl+F5**. |
| Porta 3000 ocupada | Há outra cópia rodando, provavelmente o `iniciar.bat`. Feche-a. |

---

## Atualizar o sistema depois de publicado

1. Rode `publicar\desligar-com-o-windows.bat`.
2. Substitua os arquivos do sistema pela versão nova. **Não apague a pasta `data`**, onde ficam o banco e o segredo de login.
3. Na pasta do sistema, rode `npm install --omit=dev`.
4. Rode `publicar\ligar-com-o-windows.bat`.

O túnel do Cloudflare não precisa de nenhuma mudança.
