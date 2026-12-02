# Cadastro de clientes: LVG Sistemas PDV

Guia para a equipe da LVG colocar um cliente novo no sistema. São duas formas de atender:

| Forma | Para quem | Onde fica o sistema |
|---|---|---|
| **Online (assinatura)** | A maioria dos clientes | No servidor da LVG, em `https://apelido.lvgsistemas.com.br`. O cliente só precisa de navegador e internet. |
| **Instalado na loja** | Quem não tem internet estável | No computador da loja, pelo instalador `LVG-Sistemas-PDV-Instalador-<versão>.exe`. |

Para mostrar o sistema antes de vender, use a demonstração: **https://demo.lvgsistemas.com.br** (login `demo` / `demo`, ou `caixa` / `caixa`).

---

## 1. Informações a pedir ao cliente

### Dados da empresa (obrigatórios)

- [ ] **Razão social**
- [ ] **Nome fantasia**, que aparece na tela de login e no cupom
- [ ] **CNPJ**
- [ ] **Endereço completo**, que sai no cupom
- [ ] **Telefone**, que sai no cupom
- [ ] **Endereço desejado** (apelido), por exemplo `mercadodojoao`:
  - de 3 a 30 caracteres: letras minúsculas, números e hífen;
  - sem acento e sem espaço;
  - não pode ser `painel`, `www`, `api`, `admin`, `app`, `static`, `mail` nem `demo`.

### Responsável pelo sistema (obrigatório)

- [ ] **Nome do administrador**, a pessoa que vai gerenciar o sistema na loja
- [ ] **Login do administrador**, por exemplo `joao`
- [ ] **WhatsApp ou e-mail** do administrador, para enviar o acesso

### Usuários da loja (pode ser feito depois pelo próprio cliente)

- [ ] Nome e login de cada **gerente** e de cada **operador de caixa**. O administrador cadastra em **Usuários** depois de entrar.

### Nota fiscal (NFC-e): só se o cliente for emitir nota

A emissão é feita pela **Focus NFe**. Antes de ligar no sistema, o cliente (ou o contador) precisa ter:

- [ ] **Inscrição estadual** ativa e **credenciamento para NFC-e** na SEFAZ do estado
- [ ] **CSC** (código de segurança do contribuinte), gerado no portal da SEFAZ
- [ ] **Certificado digital A1** (arquivo `.pfx` e senha)
- [ ] **Regime tributário** (Simples Nacional, MEI etc.) e o **CSOSN** e **CFOP** usados nas vendas. O contador informa.
- [ ] **Conta na Focus NFe** com a empresa cadastrada: certificado A1, CSC e regime
- [ ] **Tokens da Focus NFe**: um de homologação (teste) e um de produção

> Os tokens, o certificado e a senha do certificado são **senhas**. Peça que o cliente cole os tokens ele mesmo no sistema (Configurações → NFC-e), ou receba por um canal seguro, nunca em grupo de WhatsApp.

### Produtos (opcional, acelera o início)

- [ ] **Planilha de produtos** (Excel/CSV) com código, código de barras, nome, unidade, preço de custo, preço de venda, estoque e **NCM**. O sistema importa em **Produtos → Importar planilha**.
- [ ] Ou um **XML de nota de compra** recente: **Produtos → Importar XML (NF-e)** cadastra os produtos com NCM.

---

## 2. Cliente online (assinatura)

1. Entre em **https://painel.lvgsistemas.com.br** (código no e-mail e depois a senha).
2. Clique em **Nova loja** e preencha:
   - **Razão social**, **Nome fantasia** e **CNPJ**;
   - **Endereço da loja** (o apelido). O painel sugere a partir do nome fantasia;
   - **Nome do administrador** e **Login do administrador**.
3. Salve. O painel mostra uma **senha provisória** uma única vez. Copie na hora.
4. Envie ao cliente, de preferência em mensagem separada:
   - endereço: `https://apelido.lvgsistemas.com.br`
   - login: o que você cadastrou
   - senha provisória (no primeiro acesso o sistema obriga a criar uma senha nova)
5. Não é preciso mexer no Cloudflare: o endereço já funciona na hora.

**No primeiro acesso, junto com o cliente:**
1. Ele troca a senha.
2. **Configurações → Dados da empresa**: confere razão social, nome fantasia, CNPJ, endereço e telefone.
3. **Usuários**: cria os gerentes e operadores de caixa.
4. **Produtos**: importa a planilha ou cadastra os produtos.
5. NFC-e, se for usar:
   1. em **Configurações → NFC-e**, cola os tokens e escolhe o ambiente **homologação**;
   2. emite uma venda de teste;
   3. muda para **produção**.
6. **Caixa → Abrir caixa** e faz uma venda de teste no **PDV**.

**No dia a dia, pelo painel:**
- **Suspender**: bloqueia a loja (por exemplo, por falta de pagamento). Os dados ficam guardados.
- **Reativar**: libera de novo.
- **Nova senha do administrador**: quando o cliente esquece a senha.
- **Baixar backup**: cópia do banco da loja. O servidor também guarda 30 cópias diárias.

---

## 3. Cliente com o sistema instalado na loja

1. Leve o instalador **`LVG-Sistemas-PDV-Instalador-<versão>.exe`** (pendrive ou link).
2. No computador principal da loja, dê dois cliques. Se aparecer "O Windows protegeu o computador", clique em **Mais informações** e depois em **Executar assim mesmo**.
3. Marque **Criar atalho na área de trabalho** e **Iniciar junto com o Windows**.
4. Abra pelo atalho **LVG Sistemas PDV**, entre com **admin / admin123** e crie a senha nova.
5. Siga o mesmo roteiro do "primeiro acesso" acima (dados da empresa, usuários, produtos, NFC-e).
6. Outros caixas da mesma rede acessam pelo endereço `http://IP-DO-COMPUTADOR:3000`. O sistema mostra o IP certo. Libere o aviso do Firewall do Windows quando aparecer.
7. **Backup:** em **Configurações → Backup**, aponte a pasta para o OneDrive ou o Google Drive do cliente.

Os dados ficam em `C:\ProgramData\LVG Sistemas PDV`. Para atualizar, rode o instalador da versão nova por cima: os dados são mantidos.

---

## 4. Modelo de mensagem para o cliente

> Olá, [nome]! Seu acesso ao **LVG Sistemas PDV** está pronto:
>
> 🔗 https://[apelido].lvgsistemas.com.br
> 👤 Login: [login]
>
> A senha provisória vai na próxima mensagem. No primeiro acesso o sistema pede para você criar uma senha nova, só sua.
>
> Qualquer dúvida, é só chamar aqui no WhatsApp: (69) 99353-9978.

---

## 5. Atualizar o servidor (equipe técnica)

Quando houver uma versão nova no `main`, no computador da LVG, dentro da pasta do projeto, rode:

```powershell
powershell -ExecutionPolicy Bypass -File publicar\atualizar-oracle.ps1
```

O script:
- faz uma cópia de segurança dos dados no servidor (guarda as 10 mais recentes em `/var/backups/lvg-pdv`);
- instala a versão nova, reinicia e confere se está no ar;
- se algo falhar, volta sozinho para a versão anterior.

As lojas ficam fora do ar só uns segundos.
