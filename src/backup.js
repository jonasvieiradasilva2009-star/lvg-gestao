// Backup automático: uma cópia por dia do banco, guardando as N mais recentes.
import fs from 'node:fs';
import path from 'node:path';
import { db, st, DATA_DIR, lerConfig, comBanco, lojaAtual } from './db.js';
import { SAAS } from './modo.js';
import { listarLojas, copiarCentral } from './central.js';
import { pastaLoja, usarLoja } from './lojas.js';
import { ehDemo } from './demo.js';
import { agora, hoje, HttpError } from './util.js';

const RE_ARQUIVO = /^pdv-\d{4}-\d{2}-\d{2}\.db$/;
const salvarStatus = () => st('INSERT INTO config (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor');

/** Pasta efetiva: a configurada ou data/backups. No SaaS, sempre a pasta da loja do contexto. */
export function pastaBackup(cfg = lerConfig()) {
  if (SAAS) return path.join(pastaLoja(lojaAtual()), 'backups');
  return cfg.backup_pasta ? path.resolve(cfg.backup_pasta) : path.join(DATA_DIR, 'backups');
}

/** Confere se a pasta existe (ou pode ser criada) e aceita gravação. */
export function validarPasta(pasta) {
  if (!path.isAbsolute(pasta)) throw new HttpError(400, 'Informe o caminho completo da pasta de backup (ex.: C:\\Users\\Loja\\OneDrive\\Backup PDV)');
  try {
    fs.mkdirSync(pasta, { recursive: true });
    fs.accessSync(pasta, fs.constants.W_OK);
  } catch {
    throw new HttpError(400, `Não foi possível gravar na pasta de backup: ${pasta}`);
  }
}

export function listarBackups(pasta = pastaBackup()) {
  if (!fs.existsSync(pasta)) return [];
  return fs
    .readdirSync(pasta)
    .filter((n) => RE_ARQUIVO.test(n))
    .sort()
    .reverse()
    .map((nome) => {
      const st = fs.statSync(path.join(pasta, nome));
      return { nome, tamanho: st.size, modificado: st.mtime.toISOString() };
    });
}

/** Grava via `gerar(temp)` num arquivo temporário único e renomeia; remove o temporário se falhar. */
async function gravarAtomico(gerar, destino) {
  const temp = `${destino}.${process.pid}.${Date.now()}.parcial`;
  try {
    await gerar(temp);
    fs.renameSync(temp, destino);
  } catch (e) {
    fs.rmSync(temp, { force: true });
    throw e;
  }
}

/** Faz o backup de hoje (substitui o de hoje, se houver) e apaga os excedentes. */
export async function fazerBackup() {
  // No SaaS o backup é obrigatório e guarda sempre 30 cópias, seja qual for a configuração da loja.
  const cfg = lerConfig();
  const pasta = pastaBackup(cfg);
  try {
    validarPasta(pasta);
    const nome = `pdv-${hoje()}.db`;
    const destino = path.join(pasta, nome);
    // Grava em arquivo temporário e renomeia: a pasta sincronizada nunca vê um arquivo pela metade.
    await gravarAtomico((temp) => db.backup(temp), destino);
    const manter = SAAS ? 30 : Math.max(1, Number(cfg.backup_manter) || 30);
    for (const a of listarBackups(pasta).slice(manter)) fs.rmSync(path.join(pasta, a.nome), { force: true });
    salvarStatus().run('backup_ultimo', agora());
    salvarStatus().run('backup_erro', '');
    return SAAS ? { nome, tamanho: fs.statSync(destino).size } : { arquivo: destino, tamanho: fs.statSync(destino).size };
  } catch (e) {
    // No SaaS a mensagem não pode vazar caminhos do servidor para a loja.
    salvarStatus().run('backup_erro', `${agora()}: ${SAAS ? 'falha ao gravar o backup' : e.message}`);
    if (SAAS) throw new HttpError(500, 'Falha no backup. Tente novamente ou fale com o suporte.');
    throw e instanceof HttpError ? e : new HttpError(500, `Falha no backup: ${e.message}`);
  }
}

/** SaaS: cópia diária do central.db em DATA_DIR/backups-central (guarda 30). */
export async function backupCentral() {
  const pasta = path.join(DATA_DIR, 'backups-central');
  fs.mkdirSync(pasta, { recursive: true });
  const destino = path.join(pasta, `central-${hoje()}.db`);
  if (fs.existsSync(destino)) return false;
  await gravarAtomico((temp) => copiarCentral(temp), destino);
  const antigos = fs.readdirSync(pasta).filter((n) => /^central-\d{4}-\d{2}-\d{2}\.db$/.test(n)).sort().reverse().slice(30);
  for (const n of antigos) fs.rmSync(path.join(pasta, n), { force: true });
  return true;
}

/** SaaS: backup de cada loja ativa, uma por vez; uma falha não impede as outras. */
export async function backupTodasLojas() {
  let ok = 0;
  let falhas = 0;
  for (const loja of listarLojas()) {
    if (loja.status !== 'ativa' || ehDemo(loja)) continue; // a demo é recriada todo dia: não guarda cópias
    let uso;
    try {
      uso = usarLoja(loja.id);
      await comBanco(
        uso.conn,
        async () => {
          if (fs.existsSync(path.join(pastaBackup(), `pdv-${hoje()}.db`))) return; // já feito hoje
          await fazerBackup();
        },
        loja.id
      );
      ok++;
    } catch (e) {
      falhas++;
      console.error(`  [BACKUP] loja ${loja.id}: ${e.message}`);
    } finally {
      uso?.liberar();
    }
  }
  try {
    await backupCentral();
  } catch (e) {
    falhas++;
    console.error(`  [BACKUP] central.db: ${e.message}`);
  }
  return { ok, falhas };
}

/** Verifica periodicamente se o backup de hoje já foi feito. */
export function iniciarBackupAutomatico() {
  const verificar = async () => {
    try {
      await verificarBackup();
    } catch (e) {
      console.error(`  [BACKUP] ${e.message}`);
    }
  };
  const verificarBackup = async () => {
    if (SAAS) {
      const r = await backupTodasLojas();
      if (r.ok || r.falhas) console.log(`  Backup automático das lojas: ${r.ok} ok, ${r.falhas} falha(s)`);
      return;
    }
    const cfg = lerConfig();
    if (cfg.backup_auto !== '1') return;
    if ((cfg.backup_ultimo || '').slice(0, 10) === hoje() && fs.existsSync(path.join(pastaBackup(cfg), `pdv-${hoje()}.db`))) return;
    try {
      const r = await fazerBackup();
      console.log(`  Backup automático salvo em ${r.arquivo}`);
    } catch (e) {
      console.error(`  [BACKUP] ${e.message}`);
    }
  };
  setTimeout(verificar, 15_000).unref();
  setInterval(verificar, 30 * 60_000).unref();
}
