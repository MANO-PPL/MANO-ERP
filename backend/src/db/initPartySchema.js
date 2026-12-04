import db from '../config/database.js';
import { runSqlSchema } from './runSqlSchema.js';

runSqlSchema('003_party_schema.sql', 'crm_%', 'Party Schema')
    .then(async () => {
        await db.destroy();
        process.exit(0);
    })
    .catch(async err => {
        console.error('[Party Schema] Initialization failed:', err);
        await db.destroy();
        process.exit(1);
    });
