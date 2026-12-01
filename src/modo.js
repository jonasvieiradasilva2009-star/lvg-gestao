// Modo de execução: 'local' (um banco, uma loja) ou 'saas' (um banco por loja, por subdomínio).
import fs from 'node:fs';
import path from 'node:path';

export const MODO = process.env.MODO === 'saas' ? 'saas' : 'local';
export const SAAS = MODO === 'saas';
export const SAAS_DOMINIO = (process.env.SAAS_DOMINIO || '').trim().toLowerCase();
if (SAAS && !SAAS_DOMINIO) throw new Error('Defina SAAS_DOMINIO (ex.: seudominio.com.br) para o modo SaaS');

export const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
fs.mkdirSync(DATA_DIR, { recursive: true });

// Loja de demonstração (só no SaaS): apelido da loja e WhatsApp de contato (só dígitos, com DDI).
export const DEMO_APELIDO = (process.env.DEMO_APELIDO || '').trim().toLowerCase();
export const DEMO_WHATSAPP = (process.env.DEMO_WHATSAPP || '').replace(/\D/g, '');
