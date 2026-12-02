# Parties Module Guide & Integration Contract

**Document Version**: 1.0.0  
**Target Engine**: MySQL 8.0+ / Node.js ES Modules / Express / Knex  
**Mount Points**: `/api/parties`, `/api/projects/:id/parties`, `/api/projects/:id/org`

---

## 1. Entity Relationship (ER) Architecture

The Parties module unifies Master CRM directory records (`crm_contacts`), multi-person Points of Contact (`crm_contact_persons`), audit history (`crm_change_log`), shared lookup vocabularies (`crm_sectors`, `crm_job_nature`), project-level party links (`proj_parties`), and project-specific POC responsibilities (`rel_parties_responsibilities`).

```mermaid
---
config:
  layout: elk
  theme: base
  themeVariables:
    darkMode: true
    background: '#121316'
    primaryColor: '#1e2128'
    primaryBorderColor: '#3a3f4b'
    primaryTextColor: '#f3f4f6'
    lineColor: '#60a5fa'
    fontSize: '14px'
    attributeBackgroundColorOdd: '#181a20'
    attributeBackgroundColorEven: '#222630'
    attributeBoxBorderColor: '#3a3f4b'
    attributeTextColor: '#e5e7eb'
  er:
    layoutDirection: TB
    minEntityWidth: 190
    minEntityHeight: 40
    entityPadding: 12
    nodeSpacing: 80
    rankSpacing: 100
---
erDiagram
    direction TB

    %% SHARED LOOKUPS
    CRM_SECTORS ||--o{ CRM_CONTACTS : "sector_id"
    CRM_JOB_NATURE ||--o{ CRM_CONTACTS : "job_nature_id"

    %% MASTER CRM & POCs
    CRM_CONTACTS ||--o{ CRM_CONTACT_PERSONS : "has POCs"
    CRM_CONTACTS ||--o{ CRM_CHANGE_LOG : "audit trail"
    CRM_CONTACT_PERSONS ||--o{ CRM_INTERACTIONS : "interactions"

    %% PROJECT LINKING & RESPONSIBILITIES
    PROJ_PROJECTS ||--o{ PROJ_PARTIES : "links"
    CRM_CONTACTS ||--o{ PROJ_PARTIES : "assigned via"
    PROJ_PARTIES ||--o{ REL_PARTIES_RESPONSIBILITIES : "scopes"
    CRM_CONTACT_PERSONS ||--o{ REL_PARTIES_RESPONSIBILITIES : "project responsibilities"

    %% EXTERNAL / FUTURE MODULE CONSUMPTION
    CRM_CONTACTS ||--o{ EXTERNAL_MODULE_RECORD : "master ref"
    PROJ_PARTIES ||--o{ EXTERNAL_MODULE_RECORD : "project-scoped ref"
    CRM_CONTACT_PERSONS ||--o{ EXTERNAL_MODULE_RECORD : "POC ref"

    CRM_CONTACTS {
        int id PK
        int org_id "Tenant scope"
        varchar name "Company / Party name"
        int sector_id FK "crm_sectors.id"
        int job_nature_id FK "crm_job_nature.id"
        varchar category "Client, Contractor, Supplier, Consultant, Manufacturer, Service Provider, PMC"
        varchar location "Filterable company location"
        varchar gst_no "UNIQUE (org_id, gst_no)"
        json company_info "address, website, constitution, reference, remarks"
        enum status "active, archived"
        int created_by FK "iam_users.id"
        int updated_by FK "iam_users.id"
        datetime created_at
        datetime updated_at
    }

    CRM_CONTACT_PERSONS {
        int id PK
        int cp_id FK "crm_contacts.id (CASCADE)"
        varchar name
        varchar designation
        varchar department
        varchar telephone_no
        varchar mobile
        varchar email
        boolean is_primary "1 = active primary POC"
        enum status "active, archived"
        int created_by
        int updated_by
        datetime created_at
        datetime updated_at
    }

    CRM_CHANGE_LOG {
        int id PK
        int org_id
        int entity_id "crm_contacts.id"
        varchar action "create, update, archive, restore, delete, contact_add, contact_update, contact_primary, contact_delete"
        json before_data
        json after_data
        varchar reason
        int user_id
        datetime at
    }

    PROJ_PARTIES {
        int id PK
        int project_id FK "proj_projects.id"
        int contact_id FK "crm_contacts.id"
        timestamp joined_at
    }

    REL_PARTIES_RESPONSIBILITIES {
        int proj_party_id PK "FK -> proj_parties.id (CASCADE)"
        int proj_cp_id PK "FK -> crm_contact_persons.id (CASCADE)"
        text responsibilities
    }

    CRM_SECTORS {
        int id PK
        int org_id
        varchar sector_name
    }

    CRM_JOB_NATURE {
        int id PK
        int org_id
        varchar job_name
    }

    CRM_INTERACTIONS {
        int id PK
        int cp_id FK "crm_contact_persons.id (CASCADE)"
        varchar type "Call, WhatsApp, Email, Site Visit, Meeting"
        date interaction_date
        date follow_up_date
        text remarks
    }

    PROJ_PROJECTS {
        int id PK
        int org_id
        varchar name
        varchar location
        json metadata
    }

    EXTERNAL_MODULE_RECORD {
        int id PK
        int contact_id FK "Master party ref (PO, Invoice, etc.)"
        int proj_party_id FK "Project-scoped party ref"
        int cp_id FK "Optional POC ref"
    }
```

---

## 2. Purpose & Guarantees

The Parties module is the single source of truth for **who the organization works with**—covering Master CRM companies (Clients, Contractors, Suppliers, Consultants, Manufacturers, Service Providers, PMC), their individual Points of Contact (POCs), project-level party associations, project-scoped POC responsibilities, and Project Organization Charts.

### Normalized Contact & Company Metadata Architecture
- **Single Source of Truth (`crm_contact_persons`)**: All POC fields (`name`, `designation`, `department`, `telephone_no`, `mobile`, `email`, `is_primary`) live strictly in `crm_contact_persons` (no redundant POC columns on `crm_contacts`).
- **Primary POC Promotion & Display (`syncPrimaryToParent` & `overlayPrimaryContact`)**: Every POC mutation (`addContactPerson`, `updateContactPerson`, `setPrimaryContactPerson`, `deleteContactPerson`, `syncFromPartyPayload`) ensures an active primary POC exists in `crm_contact_persons` (auto-promoting the earliest active POC if needed). Read paths overlay the active primary POC onto the party response via `overlayPrimaryContact` (or join `crm_contact_persons` where `is_primary = 1`).
- **Flexible Company Metadata (`crm_contacts.company_info` JSON)**: Non-filterable company metadata (`address`, `website`, `constitution`, `reference`, `remarks`) is stored in `crm_contacts.company_info` JSON, while actively filtered/indexed fields (`location`, `category`, `sector_id`, `job_nature_id`, `status`) and `gst_no` (`UNIQUE (org_id, gst_no)`) remain separate columns. Read paths hydrate `company_info` keys onto top-level response properties (`hydrateCompanyInfo`), and `PATCH` updates merge partial payloads into existing `company_info` (`buildCompanyInfo`).

### 12 Invariants Guaranteed
1. **Master-First & View-Only Project Parties**: All parties and POCs originate and are edited in Master CRM (`crm_contacts`, `crm_contact_persons`). Projects only link/unlink existing Master parties via `proj_parties` and assign project-specific responsibilities (`rel_parties_responsibilities`)—project routes never create, edit, or sync Master parties or POCs.
2. **Strict Organization Scoping**: All queries and mutations on `crm_contacts`, `crm_contact_persons`, `crm_change_log`, and `proj_parties` are scoped to `org_id` (returning HTTP `404` on missing or cross-org IDs).
3. **Validated Categories & Scope Modes**: `resolveCategory` normalizes categories against `VALID_CATEGORIES` (`Contractor`, `Supplier`, `Consultant`, `Manufacturer`, `Service Provider`, `Client`, `PMC`; `'consultants'` maps to `'Consultant'`, invalid values throw `400`). `applyPartyScopeFilter` enforces uniform `party_type` filtering:
   - `client`: `LOWER(category) = 'client'`
   - `vendor`: `category IS NULL OR LOWER(category) NOT IN ('client', 'pmc')`
   - `all`: all categories
4. **Case-Insensitive Duplicate Name & GST Uniqueness Protection**: `createParty` and `batchSaveParties` enforce case-insensitive, trimmed name uniqueness within `(org_id, scopeMode)` and throw `409 Conflict` on duplicates (unless `skipDuplicateCheck: true` is passed). Empty `gst_no` values are normalized to `NULL` (`normalizeGstNo`), and duplicate non-null `(org_id, gst_no)` throws `409 Conflict`.
5. **Single Active Primary POC & Auto-Promotion**: A party has at most one active `is_primary = 1` POC. Adding the first active POC automatically marks it primary; deleting or demoting the current primary runs `syncPrimaryToParent`, which promotes the earliest remaining active POC (`id ASC`).
6. **Idempotent Project Linking**: `linkContactsToProject` verifies both project and contact exist in `org_id`, checks for an existing `(project_id, contact_id)` row, and maps `ER_DUP_ENTRY` (`1062`) to `409 Conflict`.
7. **Project-Scoped Responsibilities**: Project-specific POC roles are stored in `rel_parties_responsibilities` keyed by `(proj_party_id, proj_cp_id)` (referencing `proj_parties.id` and `crm_contact_persons.id`, both `ON DELETE CASCADE`) rather than mutating the shared `crm_contact_persons.department`.
8. **Delete vs. Archive Protection**: Hard-deleting a Master party referenced by `proj_parties` (or other FKs) catches `ER_ROW_IS_REFERENCED_2` (`1451`) and returns `409 Conflict`, directing callers to archive instead. `setPartyStatus` (`active` | `archived`) preserves historical references.
9. **Unlink vs. Delete Semantics**: Removing a party from a project (`removePartiesFromProject` or `DELETE /api/projects/:id/parties`) deletes only the `proj_parties` link—never the Master `crm_contacts` row. Deleting a Master contact person removes its `rel_parties_responsibilities` row first.
10. **Transactional Mutations & Grid Batch Saves**: `createParty`, `updateParty`, `setPartyStatus`, `deleteParties`, `linkContactsToProject`, `removePartiesFromProject`, and `batchSaveParties` (`{ created, updated, deleted }`) execute atomically inside `db.transaction(...)`.
11. **Complete Audit Trail**: `createParty`, `updateParty`, `setPartyStatus`, `deleteParties`, `batchSaveParties`, and `partyContactService` mutations (`contact_add`, `contact_update`, `contact_primary`, `contact_delete`) append `before_data`/`after_data`, `reason`, and `user_id` to `crm_change_log`.
12. **Startup Self-Healing Schema**: `initializeCrmSchema()` and `initializeProjectPartiesSchema()` idempotently create `crm_change_log` / `crm_contact_persons`, add and backfill `crm_contacts.company_info`, backfill POCs from legacy `crm_contacts` rows, ensure indexes (`idx_contacts_org_status`, `idx_cp_contact`, `idx_proj_parties_project_id`), and drop deprecated columns (`scope`, `archived_at`).

---

## 3. Integration Contract for Other & Future Modules

When building new modules (e.g., Purchase Orders, Subcontracts, Work Orders, Invoices, Material Receipts, or Site Logs) that involve a vendor, client, consultant, or POC:

1. **Store only `contact_id` (`crm_contacts.id`), `proj_parties.id`, or `cp_id` (`crm_contact_persons.id`)**:
   Never duplicate company names, GST numbers, addresses, or POC phone/email fields into downstream tables. Join or ask `partyService` / `partyContactService` at read time.
2. **Enforce Project Scope for Project Modules**:
   Project-level modules should reference `proj_parties.id` (or verify `(project_id, contact_id)` exists in `proj_parties` and `crm_contacts.org_id = orgId`) so only parties linked to that project can be selected.
3. **Foreign-Key Direction & Automatic Delete Protection**:
   Other modules may add SQL `FOREIGN KEY` constraints pointing to `crm_contacts(id)`, `proj_parties(id)`, or `crm_contact_persons(id)`; `crm_*` and `proj_parties` tables never reference downstream transactional modules. Adding a standard SQL `FOREIGN KEY` automatically protects referenced parties from hard deletion (`deleteParties` catches MySQL `ER_ROW_IS_REFERENCED_2` / `1451` and returns `409 Conflict`, advising archive instead):
   ```sql
   ALTER TABLE my_module_orders
     ADD COLUMN contact_id INT UNSIGNED NOT NULL,
     ADD CONSTRAINT fk_my_orders_party FOREIGN KEY (contact_id) REFERENCES crm_contacts(id);
   ```
4. **Archived Rows**:
   Keep existing references valid for historical records (`status = 'archived'` remains readable); hide `status = 'archived'` in pickers for new documents (`listParties` defaults to `status = 'active'`, and `getAvailableContactCandidates` excludes already-linked/archived parties).
5. **Never bypass `partyContactService` when reading/editing POCs**:
   Use `addContactPerson`, `updateContactPerson`, `upsertContactPerson`, `setPrimaryContactPerson`, `deleteContactPerson`, and `overlayPrimaryContact` so `crm_contact_persons` primary state and `crm_change_log` remain consistent.
6. **Log Interactions Against `cp_id`, Not Company ID**:
   New communication or follow-up features must reference `crm_contact_persons.id` (`cp_id`) via `interactionService` / `partyInteractionRoutes` (`/api/parties/:id/interactions`) so admins can always trace the exact person contacted; the company (`crm_contacts.id`) is resolved via `crm_contact_persons.cp_id`.
7. **Use Compatibility Facades for Legacy Callers**:
   Modules expecting `clientService` or `vendorService` method signatures (such as `agentRuntime`) should use `createClientServiceFacade(interactionSvc)` or `createVendorServiceFacade(interactionSvc)` from `partyService.js`.

---

## 4. Module Architecture & Service API Reference

### Files
| File | Responsibility |
| :--- | :--- |
| [`partyRoutes.js`](file:///d:/Projects/MANO-ERP/backend/src/modules/parties/partyRoutes.js) | Express router mounted at `/api/parties` (JWT authenticated via `authenticateJWT`, `multer` upload for bulk spreadsheets). |
| [`partyController.js`](file:///d:/Projects/MANO-ERP/backend/src/modules/parties/partyController.js) | Request/response handlers for `/api/parties*`, `/api/projects/:id/parties*`, and `/api/projects/:id/org`. |
| [`partyService.js`](file:///d:/Projects/MANO-ERP/backend/src/modules/parties/partyService.js) | Core business logic, schema initialization, Master CRUD, project party linking/unlinking, `rel_parties_responsibilities`, org chart aggregation, and client/vendor facades. |
| [`partyContactService.js`](file:///d:/Projects/MANO-ERP/backend/src/modules/parties/partyContactService.js) | `crm_contact_persons` CRUD, deduplicated `upsertContactPerson`, `syncFromPartyPayload`, `overlayPrimaryContact`, and `syncPrimaryToParent`. |
| [`partyBulkService.js`](file:///d:/Projects/MANO-ERP/backend/src/modules/parties/partyBulkService.js) | CSV/XLSX parsing (`ExcelJS`), bulk validation/import, and transactional grid `batchSaveParties`. |

### Service Functions

| Service | Group | Functions |
| :--- | :--- | :--- |
| **`partyService.js`** | **Master CRUD & Lifecycle** | `listParties(orgId, query?, options?)`, `getPartyById(orgId, id, options?)`, `createParty(orgId, data, options?)`, `updateParty(orgId, id, data, options?)`, `setPartyStatus(orgId, id, status, options?)`, `deleteParties(orgId, ids, options?)`, `listPartyChangeLog(orgId, id)` |
| **`partyService.js`** | **Project Parties & Org Chart** | `linkContactsToProject(orgId, projectId, contactIds)`, `getAvailableContactCandidates(orgId, projectId, query?)`, `getProjectParties(projectId, fields?, orgId?, options?)`, `removePartiesFromProject(projectId, ppIds)`, `resolveContactIdForProjectPerson(projectId, { personId }, orgId?)`, `savePersonResponsibilities(personId, responsibilities, connection?)`, `getProjectOrgChart(projectId)` |
| **`partyService.js`** | **Helpers, Schema & Facades** | `initializeCrmSchema()`, `initializeProjectPartiesSchema()`, `parseCompanyInfo(raw)`, `buildCompanyInfo(data, base?)`, `hydrateCompanyInfo(row)`, `normalizeGstNo(gst)`, `resolveCategory(cat, fallback?)`, `applyPartyScopeFilter(qb, scopeMode?, alias?)`, `createClientServiceFacade(interactionSvc)`, `createVendorServiceFacade(interactionSvc)` |
| **`partyContactService.js`** | **POC Management** | `listContactPersons(orgId, partyId, connection?)`, `getContactSummariesByPartyIds(orgId, partyIds, connection?)`, `overlayPrimaryContact(party, primary)`, `addContactPerson(orgId, partyId, data, options?)`, `upsertContactPerson(orgId, partyId, personId, data, options?)`, `updateContactPerson(orgId, partyId, personId, data, options?)`, `setPrimaryContactPerson(orgId, partyId, personId, options?)`, `deleteContactPerson(orgId, partyId, personId, options?)`, `syncFromPartyPayload(connection, orgId, partyId, data, options?)`, `syncPrimaryToParent(connection, orgId, partyId)` |
| **`partyBulkService.js`** | **Bulk & Grid Operations** | `parseSpreadsheetBuffer(file)`, `bulkInsertParties(orgId, rowsData, options?)`, `bulkValidateParties(orgId, rows, options?)`, `batchSaveParties(orgId, payload, options?)` |

### Error Handling (`AppError`)
- **`400 Bad Request`**: Missing required fields (`name`, `projectId`, `contact_ids`), invalid positive integer IDs, or invalid `category` or `status`.
- **`404 Not Found`**: Party, project, or contact person not found within `org_id`.
- **`409 Conflict`**: Duplicate party name on create/batch-save, duplicate `(org_id, gst_no)`, duplicate `(project_id, contact_id)` link (`ER_DUP_ENTRY` / `1062`), or deleting a party referenced by existing projects (`ER_ROW_IS_REFERENCED_2` / `1451`).

---

## 5. HTTP Routes & Data Flow

### 1. Master CRM & Contact Persons (`/api/parties` — `partyRoutes.js`)

| Method & Path | Controller | Description |
| :--- | :--- | :--- |
| `GET /api/parties` | `listParties` | List parties with search (across party fields, job nature, and active POCs), filters (`status`, `category`, `categories`, `jobs`, `sectors`, `project_id`), pagination, primary POC overlay, and latest interactions. Supports `party_type=all \| client \| vendor`. |
| `GET /api/parties/:id` | `getParty` | Fetch a single party with `contact_persons` and `interactions`. |
| `POST /api/parties` | `createParty` | Create a Master party and sync its contact persons / interactions. |
| `PATCH /api/parties/:id` | `updateParty` | Partially update a Master party (`company_info` JSON merged), sync contact persons, and write audit log. |
| `POST /api/parties/:id/archive` | `archiveParty` | Archive a party (`status = 'archived'`). |
| `POST /api/parties/:id/restore` | `restoreParty` | Restore an archived party (`status = 'active'`). |
| `GET /api/parties/:id/changelog` | `getPartyChangeLog` | Fetch audit log history from `crm_change_log` joined with `iam_users`. |
| `DELETE /api/parties/:id` | `deleteParty` | Delete a single Master party (returns `409` if referenced by projects). |
| `DELETE /api/parties` | `deleteParties` | Bulk delete Master parties by `ids`. |
| `POST /api/parties/bulk` | `bulkUpload` | Parse and bulk import an uploaded CSV/XLSX file (`multipart/form-data`, field `file`). |
| `POST /api/parties/bulk-validate` | `bulkValidate` | Dry-run validation for bulk import rows (duplicate emails/mobiles and new job natures). |
| `POST /api/parties/bulk-json` | `bulkJson` | Bulk import JSON rows (`parties` / `clients` / `vendors`). |
| `POST /api/parties/batch-save` | `batchSave` | Transactional `{ created, updated, deleted }` save for grid editors. |
| `GET /api/parties/:id/contacts` | `listPartyContactPersons` | List active contact persons for a party (primary first). |
| `POST /api/parties/:id/contacts` | `addPartyContactPerson` | Add a contact person to a party. |
| `PATCH /api/parties/:id/contacts/:personId` | `updatePartyContactPerson` | Update a contact person. |
| `PATCH /api/parties/:id/contacts/:personId/primary` | `setPrimaryPartyContactPerson` | Set a contact person as primary and sync to `crm_contacts`. |
| `DELETE /api/parties/:id/contacts/:personId` | `deletePartyContactPerson` | Delete a contact person (also cleans up `rel_parties_responsibilities`). |
| `USE /api/parties/:id/interactions` | `partyInteractionRoutes` | Nested party interactions router. |

### 2. Project Parties & Org Chart (`/api/projects/:id/...` — `projectRoutes.js`)

| Method & Path | Controller | Description |
| :--- | :--- | :--- |
| `GET /api/projects/:id/parties` | `listProjectParties` | List parties linked to the project (`proj_parties` + `crm_contacts` + `persons[]` + `rel_parties_responsibilities`). |
| `GET /api/projects/:id/parties/available` | `listAvailableProjectParties` | List active Master CRM parties not yet linked to the project. |
| `POST /api/projects/:id/parties` | `addProjectParties` | Link Master CRM parties to the project (`proj_parties`). |
| `DELETE /api/projects/:id/parties` | `removeProjectParties` | Unlink parties from the project by `pp_ids` (does not delete Master contacts). |
| `PATCH /api/projects/:id/parties/persons/:personId/responsibilities` | `updateProjectPersonResponsibilities` | Save or clear project-specific `responsibilities` in `rel_parties_responsibilities` for a linked party's contact person. |
| `GET /api/projects/:id/org` | `getOrgChart` | Build the Project Organization Chart from `proj_projects` metadata and `getProjectParties`. |

### 3. Project Parties & Org Chart Data Flow
- **View-Only Project Parties + Responsibilities**: Project parties and their POCs are read directly from `crm_contacts` and `crm_contact_persons` via `proj_parties`. Project endpoints only link/unlink Master parties (`POST`/`DELETE /api/projects/:id/parties`) and manage project-specific responsibilities (`PATCH /api/projects/:id/parties/persons/:personId/responsibilities` → `rel_parties_responsibilities`).
- **Org Chart (`GET /api/projects/:id/org`)**:
  - Reads `proj_projects` (`name`, `location`, `metadata`) and calls `getProjectParties(projectId)` to return `{ client_name, project_name, project_location, parties, directory }` without a separate org-chart table.
