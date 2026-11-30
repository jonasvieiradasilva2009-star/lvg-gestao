# PDV Web

Ponto de venda com gestão comercial que roda no navegador (computador, tablet ou celular). Vários usuários podem usar ao mesmo tempo, e cada perfil tem o seu nível de acesso.

**Módulos:** painel, PDV (frente de caixa), caixa, vendas, produtos e categorias, estoque, clientes, fornecedores, financeiro (contas a pagar e a receber), relatórios, usuários e configurações.

A especificação completa está em [PDV-WEB-CRIACAO.md](PDV-WEB-CRIACAO.md).

## Instalação no Windows

1. Instale o **Node.js LTS (22 ou mais novo)**: https://nodejs.org/pt
2. Extraia a pasta do sistema. Use "Extrair tudo"; não rode de dentro do zip.
3. Dê dois cliques em **`iniciar.bat`**.
   - Na primeira vez ele instala o sistema, o que leva alguns minutos.
   - Se aparecer "O Windows protegeu o computador", clique em **Mais informações** e depois em **Executar assim mesmo**.
   - No aviso do Firewall, clique em **Permitir acesso**. Isso é necessário para usar em outros aparelhos da rede.
4. O navegador abre em `http://localhost:3000`. Entre com **admin / admin123**. O sistema pede uma senha nova no primeiro acesso.
5. **Não feche a janela preta** enquanto estiver usando o sistema.

**Em outros computadores ou celulares da mesma rede**, acesse `http://IP-DO-COMPUTADOR:3000`, por exemplo `http://192.168.0.10:3000`. A janela do iniciar.bat mostra o endereço certo.

## macOS e Linux

```bash
./iniciar.sh
```

## Publicar na internet (HTTPS)

Siga o guia **[PUBLICAR-ONLINE.md](PUBLICAR-ONLINE.md)**: o sistema continua no computador da loja e o Cloudflare Tunnel dá um endereço seguro como `https://pdv.seudominio.com.br`, sem abrir portas no roteador. A pasta `publicar` tem os scripts para o sistema iniciar sozinho com o Windows e para conferir se está tudo no ar.

No primeiro acesso, o sistema **obriga a trocar a senha padrão** `admin123`.

## Pelo terminal (qualquer sistema)

```bash
npm install
npm start
```

- `npm run dev` reinicia o servidor a cada alteração no código.
- `npm test` roda os testes de integração da API.

## Docker

```bash
docker build -t pdv-web .
docker run -d --name pdv -p 3000:3000 -v pdv-dados:/app/data pdv-web
```

## Variáveis de ambiente

| Variável | Padrão | Uso |
|---|---|---|
| `PORT` | `3000` | Porta HTTP |
| `HOST` | `0.0.0.0` | Interface de rede |
| `DATA_DIR` | `./data` | Pasta do banco (`pdv.db`) e do segredo JWT |
| `JWT_SECRET` | gerado e salvo em `data/.jwt_secret` | Segredo dos tokens de login |
| `SEED_DEMO` | `1` | Use `0` para começar sem os dados de demonstração |

## Atalhos do PDV

| Tecla | Ação |
|---|---|
| **F2** | Buscar produto |
| **F3** | Informar cliente |
| **F6** | Desconto e acréscimo |
| **F9** | Cancelar a venda |
| **F10** | Finalizar |
| **Alt+1 a 5** | Na tela de pagamento: Dinheiro, Crédito, Débito, PIX, Crediário |

Para lançar uma quantidade junto com o código, use o multiplicador: `3*7891000315507`.

## NFC-e (nota fiscal ao consumidor)

O sistema emite NFC-e pela **Focus NFe**. Antes de usar, é preciso (uma vez, fora do sistema):

1. Inscrição estadual ativa e **credenciamento para NFC-e na SEFAZ** do estado.
2. Gerar o **CSC** no portal da SEFAZ.
3. Criar a conta na **Focus NFe** e cadastrar a empresa: certificado digital **A1**, CSC e regime tributário.
4. Em **Configurações → NFC-e**, colar os **tokens** de homologação e de produção, escolher o ambiente e ligar a emissão.
5. Preencher o **NCM** de cada produto (no cadastro ou pela entrada de XML).

**Teste primeiro em homologação** (notas sem valor fiscal) e só depois mude para produção.

No dia a dia: ao concluir a venda, clique em **Emitir NFC-e** (ou **F4**), informe o CPF se o cliente pedir e imprima o DANFE. Em **Vendas**, cada venda mostra a situação da nota, com os botões emitir, consultar, imprimir e cancelar. O cancelamento só é aceito até 30 minutos após a emissão.

Se a internet cair durante a emissão, use **Consultar na SEFAZ** antes de tentar de novo: a nota pode ter sido autorizada.

## Operador de caixa e liberação do gerente

O operador de caixa acessa só o **PDV** e o **Caixa**. Os outros módulos aparecem no menu com um cadeado.

- **Acesso fixo:** em **Usuários**, edite o operador e marque os **acessos extras** que ele pode usar (ex.: Vendas, Clientes, Estoque).
- **Liberação na hora:** quando o operador tenta abrir um módulo bloqueado ou fazer algo sem permissão (cancelar venda, salvar produto, desconto acima do limite), o sistema pede o **login e a senha de um gerente**. A liberação vale para aquela tela e para uma única gravação, e fica registrada em **Usuários → Liberações recentes**.

## Entrada de mercadoria pelo XML da nota (NF-e)

Em **Estoque → Entrada por XML** (ou **Produtos → Importar XML**), escolha o arquivo `.xml` que o fornecedor enviou. O sistema mostra **um produto por vez**:

- calcula o **custo real** (produtos + frete + IPI + ICMS-ST − desconto) por unidade;
- reconhece produtos já cadastrados pelo código de barras ou pelo código do fornecedor (aprendido nas notas anteriores);
- converte caixa em unidades (ex.: caixa com 12 → entra 12 UN);
- deixa você ajustar descrição, categoria, **markup**, **preço de venda** e **alíquota**, com a **prévia de imposto e lucro**;
- no final, cadastra o fornecedor se for novo, dá entrada no estoque e lança as **duplicatas em contas a pagar**.

A mesma nota não entra duas vezes.

## Prévia de imposto no cadastro

Em **Configurações → Regras de venda**, informe o **imposto sobre vendas (%)**, a alíquota média do seu regime (no Simples Nacional, veja o seu DAS). Ao cadastrar ou editar um produto, o sistema mostra quanto vai pagar de imposto por unidade, o lucro líquido e a margem real. Cada produto pode ter uma alíquota própria.

## Importar produtos de uma planilha

Em **Produtos → Importar planilha**, escolha um arquivo **Excel (.xlsx)** ou **CSV**. A primeira linha precisa ter os títulos das colunas (Nome, Código de barras, Preço de venda, Custo, Estoque, Categoria, Unidade...). O botão **Baixar modelo** mostra o formato.

O sistema primeiro confere a planilha e mostra o que vai acontecer em cada linha (novo, atualizar, erro). Nada é gravado até você clicar em **Importar**. Formate a coluna do código de barras como **Texto** no Excel, senão ele vira algo como `7,89E+12`.

## Backup

O sistema faz **uma cópia por dia automaticamente** enquanto estiver ligado e guarda as 30 mais recentes. Em **Configurações → Backup**:

- Escolha uma **pasta do OneDrive ou do Google Drive** (ex.: `C:\Users\Loja\OneDrive\Backup PDV`). Assim a cópia vai para a nuvem e sobrevive se o computador quebrar. Sem pasta escolhida, as cópias ficam em `data\backups`, no mesmo computador.
- Veja quando foi o último backup e se houve erro.
- Use **Fazer backup agora** ou **Baixar uma cópia** quando quiser.

**Para restaurar:** feche o sistema, renomeie `data\pdv.db` para `pdv-antigo.db` (apague também `pdv.db-wal` e `pdv.db-shm`, se existirem), copie a cópia escolhida para `data` com o nome `pdv.db` e inicie de novo.

## Segurança em produção

Para acessar pela internet, publique atrás de **HTTPS**, usando um proxy como Nginx, Caddy ou Cloudflare Tunnel. Também defina `JWT_SECRET`.

## Problemas comuns

- **"localhost não abre":** o sistema precisa estar rodando no computador, com a janela do iniciar.bat aberta.
- **Erro no `npm install`:** o Node.js instalado é anterior ao 22. Atualize e rode de novo.
- **Porta ocupada:** feche a outra janela do sistema ou rode em outra porta com `set PORT=3001` antes de iniciar.
