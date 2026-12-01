// API do painel do dono (host painel.<domínio>): operadores, lojas, senha do admin e backup.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { SEGREDO } from '../auth.js';
import { SAAS_DOMINIO, DATA_DIR } from '../modo.js';
import { central, validarApelido, lojaPorId, listarLojas, registrarEvento } from '../central.js';
import { criarBancoLoja, usarLoja, pastaLoja, senhaTemp } from '../lojas.js';
import { ehDemo } from '../demo.js';
import { podarTentativas, marcar } from './cadastros.js';
import { h, falha, HttpError, int, texto, agora, validarNovaSenha } from '../util.js';

// ---------- Limite de tentativas de login (mesma regra das lojas) ----------
const tentativas = new Map(); // chave -> { erros, bloqueadoAte }
const MAX_ERROS = 5;
const BLOQUEIO_MS = 5 * 60 * 1000;

const publicoOperador = (o) => ({ id: o.id, nome: o.nome, email: o.email, trocar_senha: !!o.trocar_senha });

// Enquanto a senha temporária não for trocada, só estas rotas funcionam.
const LIVRES_SEM_TROCA = new Set(['GET /me', 'POST /senha']);

const tokenPainel = (o) => jwt.sign({ sub: o.id, aud: 'painel', sv: o.senha_alterada_em ?? '' }, SEGREDO, { expiresIn: '12h' });

/** Exige token com `aud: 'painel'` e operador ativo. */
function autenticarPainel(req, _res, next) {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
  if (!m) return next(new HttpError(401, 'Não autenticado'));
  let payload;
  try {
    payload = jwt.verify(m[1], SEGREDO);
  } catch {
    return next(new HttpError(401, 'Sessão expirada. Entre novamente.'));
  }
  if (payload.aud !== 'painel' || payload.lib) return next(new HttpError(401, 'Token inválido'));
  const o = central().prepare('SELECT * FROM operadores WHERE id = ?').get(payload.sub);
  if (!o || !o.ativo) return next(new HttpError(401, 'Operador inativo ou inexistente'));
  if ((payload.sv ?? '') !== (o.senha_alterada_em ?? '')) return next(new HttpError(401, 'Sessão expirada. Entre novamente.'));
  req.operador = o;
  if (o.trocar_senha && !LIVRES_SEM_TROCA.has(`${req.method} ${req.path}`))
    return next(new HttpError(403, 'Troque a senha temporária antes de usar o painel', { trocar_senha: true }));
  next();
}

const idLoja = (req) => {
  const loja = lojaPorId(int(req.params.id, 'ID', { min: 1 }));
  if (!loja) throw new HttpError(404, 'Loja não encontrada');
  return loja;
};

/** A loja demo é gerenciada pelo próprio sistema: o painel não a suspende, nem mexe na senha ou no backup. */
const naoDemo = (loja) => {
  if (ehDemo(loja)) throw new HttpError(403, 'A loja de demonstração é gerenciada automaticamente');
  return loja;
};

const tamanhoBanco = (id) => {
  try {
    return fs.statSync(path.join(pastaLoja(id), 'pdv.db')).size;
  } catch {
    return 0;
  }
};
const comEndereco = (l) => ({ ...l, endereco: `https://${l.apelido}.${SAAS_DOMINIO}`, tamanho: tamanhoBanco(l.id) });

/** Roda `fn(conn)` no banco da loja, sempre liberando a conexão. */
async function naLoja(id, fn) {
  const { conn, liberar } = usarLoja(id);
  try {
    return await fn(conn);
  } finally {
    liberar();
  }
}

export function rotasPainel(r) {
  r.post(
    '/login',
    h((req, res) => {
      const email = texto(req.body?.email, 'E-mail', { obrigatorio: true, max: 120 });
      const senha = String(req.body?.senha ?? '');
      if (!senha) falha('Senha é obrigatória');
      const chave = 'painel|' + email.toLowerCase() + '|' + (req.ip || '');
      podarTentativas(tentativas);
      const t = tentativas.get(chave);
      if (t && t.bloqueadoAte > Date.now()) {
        const min = Math.ceil((t.bloqueadoAte - Date.now()) / 60000);
        throw new HttpError(429, `Muitas tentativas. Tente novamente em ${min} minuto(s).`);
      }
      const o = central().prepare('SELECT * FROM operadores WHERE email = ?').get(email);
      if (!o || !bcrypt.compareSync(senha, o.senha_hash)) {
        const erros = (t && t.bloqueadoAte <= Date.now() && t.bloqueadoAte ? 0 : t?.erros || 0) + 1;
        tentativas.set(chave, marcar(erros, erros >= MAX_ERROS ? Date.now() + BLOQUEIO_MS : 0));
        throw new HttpError(401, 'E-mail ou senha inválidos');
      }
      if (!o.ativo) throw new HttpError(401, 'Operador inativo');
      tentativas.delete(chave);
      const token = tokenPainel(o);
      res.json({ token, operador: publicoOperador(o) });
    })
  );

  r.use(autenticarPainel);

  r.get('/me', (req, res) => res.json({ operador: publicoOperador(req.operador) }));

  r.post(
    '/senha',
    h((req, res) => {
      const atual = String(req.body?.atual ?? '');
      const nova = String(req.body?.nova ?? '');
      if (!bcrypt.compareSync(atual, req.operador.senha_hash)) falha('Senha atual incorreta');
      validarNovaSenha(atual, nova);
      // Troca invalida os tokens anteriores (claim sv); devolve um novo para a sessão atual seguir.
      const sv = new Date().toISOString() + '|' + crypto.randomUUID();
      central().prepare('UPDATE operadores SET senha_hash = ?, trocar_senha = 0, senha_alterada_em = ? WHERE id = ?').run(bcrypt.hashSync(nova, 10), sv, req.operador.id);
      res.json({ ok: true, token: tokenPainel({ id: req.operador.id, senha_alterada_em: sv }) });
    })
  );

  r.get('/lojas', (_req, res) => res.json(listarLojas().map(comEndereco)));

  r.post(
    '/lojas',
    h((req, res) => {
      const b = req.body || {};
      const nome = texto(b.nome, 'Nome', { obrigatorio: true, max: 120 });
      const fantasia = texto(b.fantasia, 'Nome fantasia', { obrigatorio: true, max: 120 });
      const cnpj = texto(b.cnpj, 'CNPJ', { max: 30 });
      const apelido = validarApelido(b.apelido);
      const adminNome = texto(b.admin_nome, 'Nome do administrador', { obrigatorio: true, max: 80 });
      const adminLogin = texto(b.admin_login, 'Login do administrador', { obrigatorio: true, max: 60 });

      // Primeiro o cadastro central (garante apelido único); depois a pasta e o banco.
      let id;
      try {
        id = Number(
          central()
            .prepare("INSERT INTO lojas (apelido, nome, cnpj, status, criada_em) VALUES (?,?,?,'ativa',?)")
            .run(apelido, nome, cnpj || null, agora()).lastInsertRowid
        );
      } catch (e) {
        if (e.code === 'SQLITE_CONSTRAINT_UNIQUE') throw new HttpError(400, 'Este endereço já está em uso');
        throw e;
      }
      let criado;
      const pastaJaExistia = fs.existsSync(pastaLoja(id));
      try {
        criado = criarBancoLoja(id, {
          empresa: { empresa_nome: nome, empresa_fantasia: fantasia, empresa_cnpj: cnpj },
          admin: { nome: adminNome, login: adminLogin },
        });
        central().prepare('UPDATE lojas SET admin_usuario_id = ? WHERE id = ?').run(criado.usuarioId, id);
      } catch (e) {
        central().prepare('DELETE FROM lojas WHERE id = ?').run(id);
        if (!pastaJaExistia) fs.rmSync(pastaLoja(id), { recursive: true, force: true });
        throw e;
      }
      registrarEvento(req.operador.id, id, 'criar_loja', apelido);
      res.status(201).json({ loja: comEndereco(lojaPorId(id)), senha_temporaria: criado.senhaTemporaria });
    })
  );

  const mudarStatus = (rota, status, acao) =>
    r.post(
      rota,
      h((req, res) => {
        const loja = naoDemo(idLoja(req));
        central().prepare('UPDATE lojas SET status = ? WHERE id = ?').run(status, loja.id);
        registrarEvento(req.operador.id, loja.id, acao, loja.apelido);
        res.json({ loja: comEndereco(lojaPorId(loja.id)) });
      })
    );
  mudarStatus('/lojas/:id/suspender', 'suspensa', 'suspender_loja');
  mudarStatus('/lojas/:id/reativar', 'ativa', 'reativar_loja');

  r.get(
    '/lojas/:id/admins',
    h((req, res) =>
      naLoja(idLoja(req).id, (conn) =>
        res.json(conn.prepare("SELECT id, nome, login, ativo FROM usuarios WHERE perfil = 'admin' ORDER BY id").all())
      )
    )
  );

  r.post(
    '/lojas/:id/nova-senha-admin',
    h((req, res) => {
      const loja = naoDemo(idLoja(req));
      return naLoja(loja.id, (conn) => {
        const senha = senhaTemp();
        const hash = bcrypt.hashSync(senha, 10);
        let alvo = loja.admin_usuario_id ? conn.prepare("SELECT id, login FROM usuarios WHERE id = ? AND perfil = 'admin'").get(loja.admin_usuario_id) : null;
        if (!alvo) {
          // O admin principal foi apagado: usa o usuário escolhido (precisa ser admin) ou recria.
          const admins = conn.prepare("SELECT id, nome, login, ativo FROM usuarios WHERE perfil = 'admin' ORDER BY id").all();
          if (req.body?.usuario_id !== undefined && req.body?.usuario_id !== null) {
            alvo = admins.find((a) => a.id === Number(req.body.usuario_id));
            if (!alvo) falha('O usuário escolhido não é administrador desta loja');
          } else if (admins.length) {
            throw new HttpError(400, 'O administrador principal não existe mais. Escolha um dos administradores da loja.', { admins });
          } else {
            let login = 'admin';
            for (let n = 2; conn.prepare('SELECT 1 FROM usuarios WHERE login = ?').get(login); n++) login = `admin${n}`;
            const id = Number(
              conn
                .prepare('INSERT INTO usuarios (nome, login, senha_hash, perfil, ativo, criado_em, trocar_senha) VALUES (?,?,?,?,1,?,1)')
                .run('Administrador', login, hash, 'admin', agora()).lastInsertRowid
            );
            alvo = { id, login };
          }
          central().prepare('UPDATE lojas SET admin_usuario_id = ? WHERE id = ?').run(alvo.id, loja.id);
        }
        conn.prepare('UPDATE usuarios SET senha_hash = ?, trocar_senha = 1, ativo = 1 WHERE id = ?').run(hash, alvo.id);
        registrarEvento(req.operador.id, loja.id, 'nova_senha_admin', alvo.login);
        res.json({ login: alvo.login, senha_temporaria: senha });
      });
    })
  );

  r.get(
    '/lojas/:id/backup',
    h(async (req, res) => {
      const loja = naoDemo(idLoja(req));
      const pasta = path.join(DATA_DIR, 'tmp-painel');
      fs.mkdirSync(pasta, { recursive: true });
      const temp = path.join(pasta, `backup-painel-${crypto.randomUUID()}.db`);
      try {
        await naLoja(loja.id, (conn) => conn.backup(temp));
        registrarEvento(req.operador.id, loja.id, 'backup_loja', loja.apelido);
        const nome = `pdv-${loja.apelido}-${agora().slice(0, 10)}.db`;
        await new Promise((ok, no) => res.download(temp, nome, (e) => (e && !res.headersSent ? no(e) : ok())));
      } finally {
        fs.rmSync(temp, { force: true });
      }
    })
  );
}
