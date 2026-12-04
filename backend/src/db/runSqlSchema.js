import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import db from '../config/database.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Shared standalone DDL runner for manual schema initialization scripts.
 * Composable: does not destroy the DB pool or call process.exit().
 */
export async function runSqlSchema(sqlFileName, tablePrefix, label) {
    const sqlPath = path.join(__dirname, 'sql', sqlFileName);
    const rawSql = fs.readFileSync(sqlPath, 'utf8');

    const cleanedSql = rawSql
        .split('\n')
        .filter(line => !line.trim().startsWith('--'))
        .join('\n');

    const statements = cleanedSql
        .split(';')
        .map(s => s.trim())
        .filter(Boolean);

    console.log(`[${label}] Executing ${statements.length} DDL statements from ${sqlPath}...`);

    for (const stmt of statements) {
        await db.raw(stmt);
    }

    const [tables] = await db.raw(`SHOW TABLES LIKE '${tablePrefix}'`);
    const created = tables.map(r => Object.values(r)[0]);
    console.log(`[${label}] Verified tables (${created.length}): ${created.join(', ')}`);

    return { created };
}
