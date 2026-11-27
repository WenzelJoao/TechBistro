import 'dotenv/config';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';

const diretorio = path.dirname(fileURLToPath(import.meta.url));
const arquivos = (await readdir(diretorio))
  .filter((arquivo) => arquivo.endsWith('.sql'))
  .sort();

const conexao = await mysql.createConnection({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  multipleStatements: true,
});

try {
  for (const arquivo of arquivos) {
    const sql = await readFile(path.join(diretorio, arquivo), 'utf8');
    await conexao.query(sql);
    console.log(`✓ ${arquivo}`);
  }
} finally {
  await conexao.end();
}
