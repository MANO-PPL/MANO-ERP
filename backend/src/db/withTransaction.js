import db from '../config/database.js';

/**
 * Runs work inside an existing Knex transaction or starts a new one.
 */
export async function withTransaction(externalTrx, callback) {
    if (externalTrx) {
        return callback(externalTrx);
    }
    return db.transaction(async trx => callback(trx));
}
