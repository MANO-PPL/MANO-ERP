import db from '../src/config/database.js';
import * as eventService from '../src/modules/events/eventService.js';

/**
 * Finds and cleans all Event Kernel rows whose lines reference a Client party
 * (crm_contacts.category = 'client').
 *
 * Usage:
 *   node backend/scripts/clean-event-client-rows.js           # clean all client event rows
 *   node backend/scripts/clean-event-client-rows.js --dry-run # report only
 */
async function main() {
    const dryRun = process.argv.includes('--dry-run');

    const clientLines = await db('evt_event_line as l')
        .join('evt_event as e', 'e.id', 'l.event_id')
        .join('proj_parties as pp', 'pp.id', 'l.party_id')
        .join('crm_contacts as c', 'c.id', 'pp.contact_id')
        .whereRaw("LOWER(c.category) = 'client'")
        .select('e.id as event_id', 'e.org_id', 'e.project_id', 'e.status', 'e.reverses_event_id', 'l.id as line_id', 'c.name as client_name');

    if (clientLines.length === 0) {
        console.log('No evt_event_line rows referencing Client parties found.');
        return;
    }

    const baseEventIds = [...new Set(clientLines.map(r => Number(r.event_id)))];
    const related = await db('evt_event')
        .whereIn('reverses_event_id', baseEventIds)
        .orWhereIn('ref_event_id', baseEventIds)
        .select('id');

    const allEventIds = [...new Set([...related.map(r => Number(r.id)), ...baseEventIds])].sort((a, b) => b - a);
    const affectedEvents = await db('evt_event')
        .whereIn('id', allEventIds)
        .orderBy('id', 'desc')
        .select('id', 'org_id', 'project_id', 'status', 'reverses_event_id');

    console.log(`Found ${clientLines.length} client line(s) across ${affectedEvents.length} event(s).`);
    if (dryRun) {
        console.log(JSON.stringify(clientLines, null, 2));
        return;
    }

    // Attempt child-first atomic hard delete
    let hardDeleted = false;
    try {
        await db.transaction(async (trx) => {
            await trx('evt_event_line').whereIn('event_id', allEventIds).delete();
            await trx('evt_event').whereIn('id', allEventIds).whereNotNull('reverses_event_id').delete();
            await trx('evt_event').whereIn('id', allEventIds).whereNotNull('ref_event_id').delete();
            await trx('evt_event').whereIn('id', allEventIds).delete();
        });
        hardDeleted = true;
        console.log(`Hard-deleted ${allEventIds.length} event(s) and their lines.`);
    } catch (err) {
        console.log(`Hard delete blocked (${err.code || err.message}); falling back to draft-delete + reversal...`);
    }

    if (!hardDeleted) {
        let deletedDrafts = 0;
        let reversedCount = 0;
        const reversedSet = new Set();

        const reverseWithDependents = async (ev) => {
            if (reversedSet.has(ev.id)) return;
            const cur = await db('evt_event').where({ id: ev.id }).first();
            if (!cur) return;
            if (cur.status === 'draft') {
                await eventService.deleteDraft(cur.id, cur.org_id);
                deletedDrafts += 1;
                reversedSet.add(ev.id);
                return;
            }
            if (cur.status !== 'posted' || cur.reverses_event_id) {
                reversedSet.add(ev.id);
                return;
            }
            // Reverse any posted, non-reversed dependents first
            const deps = await db('evt_event as d')
                .leftJoin('evt_event as rev', 'rev.reverses_event_id', 'd.id')
                .where('d.ref_event_id', cur.id)
                .where('d.status', 'posted')
                .whereNull('rev.id')
                .select('d.id', 'd.org_id', 'd.status', 'd.reverses_event_id');
            for (const dep of deps) {
                await reverseWithDependents(dep);
            }
            await eventService.reverseEvent(cur.id, {
                reason: '[CLEANUP] Remove client party from events',
                userId: 1,
                orgId: cur.org_id,
            });
            reversedCount += 1;
            reversedSet.add(ev.id);
        };

        for (const ev of affectedEvents) {
            await reverseWithDependents(ev);
        }
        console.log(`Cleanup complete via fallback: deleted ${deletedDrafts} draft(s), reversed ${reversedCount} posted event(s).`);
    }
}

main()
    .catch(err => {
        console.error('Cleanup failed:', err);
        process.exitCode = 1;
    })
    .finally(() => db.destroy());
