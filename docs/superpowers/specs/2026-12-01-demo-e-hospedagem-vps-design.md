# Loja de demonstração e hospedagem em VPS: design

Data: 2026-12-01. Versão alvo: 2.2.0.

## Intenção

Divulgar o LVG Sistemas PDV. O lojista interessado recebe um link, entra numa **loja de demonstração** e testa o sistema sozinho. Se gostar, a equipe da LVG cria a loja dele no painel (já existente no modo SaaS), com subdomínio próprio (`apelido.<domínio>`), e ele passa a usar de verdade.

Sucesso: o sistema está no ar num VPS, com HTTPS:
- `demo.<domínio>` abre a loja de demonstração com o login à vista;
- `painel.<domínio>` cria as lojas dos clientes;
- cada cliente usa o seu subdomínio.

Os dados da demo voltam ao estado inicial todo dia.

## Decisões do usuário

- A loja pública é **só demonstração**. A loja do cliente é criada manualmente pela equipe no painel, depois do interesse.
- Hospedagem: **servidor VPS** (não plataforma tipo Railway).

## Abordagens de hospedagem

- **VPS + Docker + Cloudflare Tunnel (escolhida).** Custa de R$ 25 a 45 por mês e guarda os bancos SQLite em disco próprio. O túnel dá HTTPS e o curinga `*.<domínio>` sem abrir portas no servidor.
- Railway (PaaS): mais simples de configurar, mas é cobrado em dólar, cresce de custo e tem disco limitado.
- Computador local com túnel: grátis, mas para quando o computador desliga. Não serve para divulgar.

## Objetivos

1. **Loja de demonstração** no modo SaaS, identificada pela variável `DEMO_APELIDO` (ex.: `demo`):
   - Criada e recriada por código (`recriarDemo()`), com dados de exemplo:
     - empresa fictícia;
     - cerca de 30 produtos de mercado/conveniência com estoque;
     - alguns clientes e fornecedores;
     - vendas dos últimos 30 dias, para o painel e os relatórios mostrarem números;
     - usuários `demo` (gerente), `caixa` (operador) e `admin`, este com senha aleatória não divulgada.
   - **Recriada todo dia às 4h** (horário de Brasília) e na partida do servidor, se ainda não existir. A recriação fecha a conexão da loja, troca o banco por um novo e reabre.
   - **Login à vista:** a tela de entrada da demo mostra "Usuário: demo / Senha: demo" (e "caixa / caixa") com um botão "Entrar na demonstração".
   - **Bloqueios na demo** (o servidor responde 403 "Indisponível na demonstração"):
     - trocar senha e gerenciar usuários;
     - configurar NFC-e, emitir NFC-e e cancelar NFC-e;
     - alterar configurações da empresa e do backup;
     - baixar backup e restaurar;
     - buscar XML na Focus.
   - O resto funciona: vender no PDV, cadastrar produtos, estoque, financeiro, relatórios, relatório fiscal (vazio de notas), importar planilha.
   - **Faixa fixa no topo:** "Loja de demonstração: os dados voltam ao início todo dia. Gostou? Fale com a gente", com link para o WhatsApp (`DEMO_WHATSAPP`, número com DDI).
   - O painel lista a demo, mas não deixa suspender, gerar senha nem apagar essa loja.
2. **Domínio raiz:** `<domínio>` e `www.<domínio>` redirecionam para `demo.<domínio>`. Uma página de apresentação fica para depois.
3. **Hospedagem no VPS:**
   - `docker-compose.yml` com dois serviços: o sistema (imagem do Dockerfile, volume `dados`) e o `cloudflared` (token do túnel via arquivo `.env`, que nunca vai para o git);
   - `TRUST_PROXY` configurado para a rede interna do Docker, para o IP real do cliente valer no bloqueio de login;
   - Guia `HOSPEDAR-VPS.md`, passo a passo em português:
     1. contratar o VPS (Ubuntu 24.04, 1 vCPU e 1–2 GB já bastam);
     2. instalar Docker;
     3. colocar o domínio no Cloudflare;
     4. criar o túnel com os hostnames `*.<domínio>`, `<domínio>` e `www.<domínio>`;
     5. subir com `docker compose up -d`;
     6. criar o operador do painel;
     7. proteger o painel com Cloudflare Access;
     8. atualizar a versão (`git pull && docker compose up -d --build`);
     9. copiar os backups para fora do servidor.
   - Script `publicar/atualizar-vps.sh` (pull, build, up e verificação de saúde).
- O guia trata o repositório do GitHub como **privado**: o servidor baixa o código com uma *deploy key* somente leitura, criada no próprio servidor. A chave nunca vai para o git. Se o repositório for público, esse passo pode ser pulado. *(Minha decisão.)*
- O guia segue a próxima versão (2.2.0), que inclui a demo.

## Não objetivos

- Cadastro automático de lojas pelo próprio cliente, cobrança e planos.
- Página de apresentação (landing page). Por enquanto, o domínio raiz leva à demo.
- Uma demo separada por visitante: todos os visitantes usam a mesma loja demo ao mesmo tempo. *(Minha decisão: é muito mais simples e, como os dados voltam todo dia, a bagunça é limitada.)*
- Backup automático para fora do servidor (o guia mostra como fazer com `rclone`, mas não é automatizado no sistema).

## Anti-objetivos

- Um visitante da demo nunca pode trancar a demo para os outros (trocar senha, apagar usuário), emitir nota real nem ver dados de outra loja.
- Nada da demo pode afetar as lojas reais nem o modo local.
- O token do túnel nunca vai para o repositório.

## Restrições

- A demo só existe no modo SaaS e só quando `DEMO_APELIDO` estiver definida. Sem ela, nada muda.
- A recriação da demo usa as funções existentes de `src/lojas.js` (`criarBancoLoja`, conexões por loja). Ela não pode deixar requisições em andamento usando um banco apagado: a troca acontece com a conexão fechada e reaberta.
- Testes em `node:test`:
  - os bloqueios na demo;
  - a recriação (dados voltam ao estado inicial);
  - o redirecionamento do domínio raiz;
  - nenhuma mudança para lojas normais.
- README e PDV-WEB-CRIACAO.md atualizados.

## Deixado para quem implementar

- Lista exata de produtos e valores de exemplo, desde que sejam realistas para um mercadinho.
- Layout da faixa e do quadro de login da demo, reaproveitando os estilos existentes.
- Nomes internos, desde que as variáveis `DEMO_APELIDO` e `DEMO_WHATSAPP` sejam essas.
