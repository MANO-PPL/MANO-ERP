import db from '../config/database.js';
import { runSqlSchema } from './runSqlSchema.js';

runSqlSchema('002_catalog_schema.sql', 'cat_%', 'Catalog Schema')
    .then(async () => {
        await db.destroy();
        process.exit(0);
    })
    .catch(async err => {
        console.error('[Catalog Schema] Initialization failed:', err);
        await db.destroy();
        process.exit(1);
    });
