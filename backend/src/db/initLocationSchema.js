import db from '../config/database.js';
import { runSqlSchema } from './runSqlSchema.js';

runSqlSchema('001_location_schema.sql', 'loc_%', 'Location Schema')
    .then(async () => {
        await db.destroy();
        process.exit(0);
    })
    .catch(async err => {
        console.error('[Location Schema] Initialization failed:', err);
        await db.destroy();
        process.exit(1);
    });
