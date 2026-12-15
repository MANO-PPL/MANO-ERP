import db from '../config/database.js';
import { runLocationTestSuite } from '../modules/locations/locationTests.js';
import { runLocationApiTests } from '../modules/locations/locationApiTests.js';
import { runCatalogTestSuite } from '../modules/catalog/catalogTests.js';
import { runCatalogApiTestSuite } from '../modules/catalog/catalogApiTests.js';
import { runPartyTestSuite } from '../modules/parties/partyTests.js';
import { runPartyApiTestSuite } from '../modules/parties/partyApiTests.js';
import { runEventTestSuite } from '../modules/events/eventTests.js';

/**
 * Serializes all backend module integration & API security suites
 * so shared test DB resources never race.
 */
async function runAllTests() {
    const reports = [];
    try {
        reports.push({ name: 'Location Service (27 cases)', ...(await runLocationTestSuite({ closeDb: false })) });
        reports.push({ name: 'Location API Security', ...(await runLocationApiTests({ closeDb: false })) });
        reports.push({ name: 'Catalog Service', ...(await runCatalogTestSuite({ closeDb: false })) });
        reports.push({ name: 'Catalog API Security', ...(await runCatalogApiTestSuite({ closeDb: false })) });
        reports.push({ name: 'Party Service', ...(await runPartyTestSuite({ closeDb: false })) });
        reports.push({ name: 'Party API Security', ...(await runPartyApiTestSuite({ closeDb: false })) });
        reports.push({ name: 'Event Kernel (58 cases)', ...(await runEventTestSuite({ closeDb: false })) });

        let totalFailed = 0;
        console.log('\n==================== ALL SUITES SUMMARY ====================');
        for (const r of reports) {
            const failed = r.failed || 0;
            const passed = r.passed || 0;
            totalFailed += failed;
            console.log(`- ${r.name}: ${passed} passed, ${failed} failed`);
        }
        console.log('============================================================\n');

        await db.destroy();
        process.exit(totalFailed > 0 ? 1 : 0);
    } catch (err) {
        console.error('Fatal test suite error:', err);
        await db.destroy();
        process.exit(1);
    }
}

runAllTests();
