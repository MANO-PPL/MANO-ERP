# Module 3: Event Kernel

**Dev Lab**: `/dev/event-lab`  
**Service API**: `backend/src/modules/events/eventService.js`

---

## Guarantees
1. **Single Fact Ledger**: All site movements (`SUPPLY`, `TRANSFER`), deliveries (`DELIVERY`), write-offs (`WRITE_OFF`), and daily reports (`DAILY_REPORT`) are recorded as immutable events with typed lines (`evt_event`, `evt_event_line`).
2. **6-Step Atomic Posting Pipeline**: `Fields → Scope → Units → Lock (evt_lock ascending) → Rules → Commit (evt_sequence gap-free doc_no)`. Failed postings roll back completely without consuming a document number.
3. **Immutability & Corrections**: Posted events and lines cannot be edited or deleted. Mistakes are corrected via `reverseEvent` (negated lines on the same date, forward stock check) or `correctEvent` (reverses + opens a pre-filled draft).
4. **Module Isolation**: Cross-module validation and label resolution go strictly through Catalog, Location, and Party service APIs; foreign keys with `ON DELETE RESTRICT` + `registerWithOtherModules()` prevent deleting referenced records.
5. **IST Business Clock**: Future-date validation uses `backend/src/utils/businessClock.js` (`Asia/Kolkata`), shared with Catalog.

## Adding a New Event Type or Line Type
1. Insert rows into `evt_event_type`, `evt_line_type`, and `evt_event_type_line_type` (with `header_schema` / `data_schema`).
2. If a new posting rule is required, add a rule file under `backend/src/modules/events/rules/` and register it by name in `backend/src/modules/events/rules/index.js` (unknown `posting_rule` names fail fast at startup).

## Integration Contract for Consuming Modules
- **Writes**: Call `createDraft`, `updateDraft`, `deleteDraft`, `validateDraft`, `postEvent`, `reverseEvent`, `correctEvent` from `eventService.js`. Never `INSERT`/`UPDATE`/`DELETE` `evt_*` tables directly.
- **Reads**: Call `getEvent`, `listEvents`, `getEventTypes`, `getStockPosition`, `getPartyPassbook`, `getProgressTotals`, `getUsageTotals`. Never cache computed totals.
