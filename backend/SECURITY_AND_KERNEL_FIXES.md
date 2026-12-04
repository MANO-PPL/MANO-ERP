# What we changed and why

This is a simple summary of all work done before Step 3 (Event Kernel).
The four modules — Location, Catalog, Parties, and the shared code —
are now tested, tenant-safe, and ready for the kernel to call.

## 1. Shared code (used by every module)

- Added one helper to run database transactions. Now all modules use
  the same helper instead of each writing its own.
- Added one helper to run SQL schema files by hand. It does not close
  the database or exit the process by itself anymore.
- Added one shared project access check. It verifies:
  - the user is in the right organization,
  - the project belongs to that organization,
  - the user is assigned to the project,
  - edit/write actions are gated by each user's `system_permissions` and `project_permissions` (no hardcoded `client` user tag).
- Fixed a bug where admins from one organization could access another
  organization's projects. The organization check now runs before the
  admin bypass.
- Fixed error messages. API responses no longer return stack traces
  or raw database errors.
- Added rate limiting to catalog, parties, interactions, projects,
  and ledger routes.
- Added one test command (`npm test`) that runs all suites one by one
  so they do not clash over test data.

## 2. Location module

- Added real SQL schema files and a manual setup script.
- Fixed tenant access: the organization now always comes from the
  logged-in user, never from the request body.
- Added project membership and per-user permission checks on every route.
- Added `assertProjectScoped()`. The kernel can call it to prove a
  location belongs to the right project and organization.
- Fixed duplicate-name races. Two users creating the same location at
  the same time now get a clean error, not a raw MySQL error.
- Removed a hack that tried to insert an `org_id` column that does not
  exist.
- Updated the guide: other modules must not join `loc_location` tables.
  They must call the service. New records must also check that the
  location is active.
- Added tests: 27 service cases and 6 API security cases.

## 3. Catalog module

- Fixed cross-tenant data access. Rates, norms, conversions, sync,
  change logs, and units now check who owns the record before reading
  or changing it.
- Fixed unsafe image handling:
  - file paths can no longer escape the uploads folder,
  - S3 links must belong to our bucket and to the user's organization,
  - clients can no longer supply their own `image_url`.
- Fixed the media preview route. It now rejects outside URLs instead
  of redirecting to them.
- Fixed the dev lab:
  - project checks no longer fail open,
  - test runs no longer turn off database constraints,
  - test hooks are saved and restored,
  - the test suite is loaded only when tests are actually run,
  - the test suite no longer forces the whole server into test mode.
- Added rate limiting.
- Added a cross-tenant security test (test 10.8).

## 4. Parties, interactions, ledger, and projects

- Added real SQL schema files and a manual setup script for parties.
- Fixed cross-tenant org charts and party unlinking. Both now check
  the project's organization.
- Added usage checks so a party linked to old transactions cannot be
  unlinked silently.
- Fixed the order of contact-person deletion so permissions are
  checked before rows are cleared.
- Added organization checks for sector and job nature IDs.
- Fixed bulk upload:
  - maximum 5 MB,
  - only CSV and Excel files,
  - all rows succeed or all rows roll back,
  - no raw database errors in the response.
- Replaced `isClient` / `user_type === 'client'` checks with per-user `system_permissions` (`requireSystemPermission('parties')`) and `project_permissions` checks across party, interaction, catalog, location, agent, and project routes.
- Fixed ledger security. It now requires login and checks the
  project and organization on every route.
- Fixed spreadsheet exports so names starting with `=` or `+` cannot
  become active formulas.
- Added kernel-facing party functions:
  - `assertProjectParty()` resolves by `proj_parties.id`,
  - `isSupplier()` checks the project party link and follows Master `crm_contacts.category` (no `supplier_override` column).
- Routed agent party/POC writes (`projectParties.update`, `directory.create`, `directory.update`, bulk vendor import) through `partyService` and `partyContactService` so `company_info` JSON and `crm_change_log` are always updated.
- Fixed three agent bugs where the wrong user ID was used.
- Added tests: 42 service cases (`partyTests.js`) and 14 API security cases (`partyApiTests.js`).