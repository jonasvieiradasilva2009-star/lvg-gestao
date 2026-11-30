// Cria um operador do painel do dono: npm run painel:operador -- --email x --nome y
// Mostra uma senha temporária; a troca é obrigatória no primeiro acesso.
import bcrypt from 'bcryptjs';
import { central, fecharCentral } from '../src/central.js';
import { senhaTemp } from '../src/lojas.js';

function arg(nome) {
  const i = process.argv.indexOf(`--${nome}`);
  return i >= 0 ? String(process.argv[i + 1] ?? '').trim() : '';
}

const email = arg('email');
const nome = arg('nome');
if (!email || !nome || !email.includes('@')) {
  console.error('Uso: npm run painel:operador -- --email dono@exemplo.com --nome "Nome do operador"');
  process.exit(1);
}

let codigo = 0;
try {
  if (central().prepare('SELECT 1 FROM operadores WHERE email = ?').get(email)) {
    console.error(`Já existe um operador com o e-mail ${email}.`);
    codigo = 1;
  } else {
    const senha = senhaTemp();
    central()
      .prepare('INSERT INTO operadores (nome, email, senha_hash, ativo, trocar_senha, criado_em) VALUES (?,?,?,1,1,?)')
      .run(nome, email, bcrypt.hashSync(senha, 10), new Date().toISOString());
    console.log('');
    console.log(`  Operador criado: ${nome} <${email}>`);
    console.log(`  Senha temporária: ${senha}`);
    console.log('  A troca da senha é obrigatória no primeiro acesso. Anote agora: ela não será mostrada de novo.');
    console.log('');
  }
} finally {
  fecharCentral();
}
process.exit(codigo);
