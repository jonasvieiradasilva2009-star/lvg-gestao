// Backup automático: uma cópia por dia do banco, guardando as N mais recentes.
import fs from 'node:fs';
import path from 'node:path';
import { db, st, DATA_DIR, lerConfig } from './db.js';
import { agora, hoje, HttpError } from './util.js';

const RE_ARQUIVO = /^pdv-\d{4}-\d{2}-\d{2}\.db$/;
const salvarStatus = () => st('INSERT INTO config (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor');

/** Pasta efetiva: a configurada ou data/backups. */
export function pastaBackup(cfg = lerConfig()) {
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

/** Faz o backup de hoje (substitui o de hoje, se houver) e apaga os excedentes. */
export async function fazerBackup() {
  const cfg = lerConfig();
  const pasta = pastaBackup(cfg);
  try {
    validarPasta(pasta);
    const nome = `pdv-${hoje()}.db`;
    const destino = path.join(pasta, nome);
    // Grava em arquivo temporário e renomeia: a pasta sincronizada nunca vê um arquivo pela metade.
    const temp = destino + '.parcial';
    await db.backup(temp);
    fs.renameSync(temp, destino);
    const manter = Math.max(1, Number(cfg.backup_manter) || 30);
    for (const a of listarBackups(pasta).slice(manter)) fs.rmSync(path.join(pasta, a.nome), { force: true });
    salvarStatus().run('backup_ultimo', agora());
    salvarStatus().run('backup_erro', '');
    return { arquivo: destino, tamanho: fs.statSync(destino).size };
  } catch (e) {
    salvarStatus().run('backup_erro', `${agora()}: ${e.message}`);
    throw e instanceof HttpError ? e : new HttpError(500, `Falha no backup: ${e.message}`);
  }
}

/** Verifica periodicamente se o backup de hoje já foi feito. */
export function iniciarBackupAutomatico() {
  const verificar = async () => {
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
