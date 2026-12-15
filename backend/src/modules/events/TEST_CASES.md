# Event Kernel Test Cases & Database Trace

This document records the exact test inputs (in JSON), assertions, and database rows written by:
1. [test-event-recording.js](file:///d:/Projects/MANO-ERP/backend/scripts/test-event-recording.js) — 11-step recording-only functional test (runs inside a single `READ COMMITTED` transaction and rolls back at the end, leaving zero rows in the DB).
2. [eventTests.js](file:///d:/Projects/MANO-ERP/backend/src/modules/events/eventTests.js) — 58-case integration & concurrency suite.

---

## Part 1: Functional Recording Test (`test-event-recording.js`)

**Setup resolved dynamically from the target project (`orgId`, `projectId`, `userId = 1`):**
- `supplier`: first project party where `isSupplier(...) === true`
- `conA`, `conB`: first two non-supplier project parties
- `material` (`matUnit = material.base_unit_id`), optional `labour` (`labour.base_unit_id`)
- `activity` (`activity.output_unit_id`), `location`, `today` (local server date `YYYY-MM-DD`)

---

### Step 1: Create `SUPPLY` Draft (`eventService.createDraft`)

**Exact Input Values:**
```json
{
  "orgId": "<orgId>",
  "projectId": "<projectId>",
  "typeCode": "SUPPLY",
  "eventDate": "<today>",
  "remarks": "[REC-TEST] supply",
  "userId": null,
  "lines": [
    {
      "lineType": "SUPPLY_GIVE",
      "partyId": "<supplier.id>",
      "resourceId": "<material.id>",
      "qty": 100,
      "unitId": "<matUnit>",
      "notes": "give"
    },
    {
      "lineType": "SUPPLY_RECEIVE",
      "partyId": "<conA.id>",
      "resourceId": "<material.id>",
      "qty": 100,
      "unitId": "<matUnit>",
      "locationId": null
    }
  ]
}
```

**Database Rows Added:**
```json
{
  "evt_event": [
    {
      "org_id": "<orgId>",
      "project_id": "<projectId>",
      "type_id": "<SUPPLY.id>",
      "event_date": "<today>",
      "status": "draft",
      "doc_no": null,
      "ref_event_id": null,
      "reverses_event_id": null,
      "header_data": null,
      "remarks": "[REC-TEST] supply",
      "created_by": null
    }
  ],
  "evt_event_line": [
    {
      "line_no": 1,
      "line_type_id": "<SUPPLY_GIVE.id>",
      "party_id": "<supplier.id>",
      "resource_id": "<material.id>",
      "qty": "100.000000",
      "unit_id": "<matUnit>",
      "base_qty": null,
      "notes": "give"
    },
    {
      "line_no": 2,
      "line_type_id": "<SUPPLY_RECEIVE.id>",
      "party_id": "<conA.id>",
      "resource_id": "<material.id>",
      "qty": "100.000000",
      "unit_id": "<matUnit>",
      "base_qty": null,
      "notes": null
    }
  ]
}
```

---

### Step 2: Update Draft (`eventService.updateDraft`)

**Exact Input Values:**
```json
{
  "remarks": "[REC-TEST] supply edited",
  "lines": [
    {
      "lineNo": 1,
      "lineType": "SUPPLY_GIVE",
      "partyId": "<supplier.id>",
      "resourceId": "<material.id>",
      "qty": 120,
      "unitId": "<matUnit>"
    },
    {
      "lineNo": 2,
      "lineType": "SUPPLY_RECEIVE",
      "partyId": "<conA.id>",
      "resourceId": "<material.id>",
      "qty": 120,
      "unitId": "<matUnit>"
    }
  ]
}
```

**Database Rows Updated / Replaced:**
```json
{
  "evt_event": { "remarks": "[REC-TEST] supply edited" },
  "evt_event_line": [
    { "line_no": 1, "line_type_id": "<SUPPLY_GIVE.id>", "qty": "120.000000", "base_qty": null },
    { "line_no": 2, "line_type_id": "<SUPPLY_RECEIVE.id>", "qty": "120.000000", "base_qty": null }
  ]
}
```

---

### Step 3: Post `SUPPLY` (`eventService.postEvent`)

**Exact Input Values:**
```json
{
  "eventId": "<draft.id>",
  "userId": 1,
  "orgId": "<orgId>"
}
```

**Database Rows Added / Updated (`conA` stock `+120`):**
```json
{
  "evt_lock": [{ "project_id": "<projectId>", "resource_id": "<material.id>" }],
  "evt_sequence": [{ "project_id": "<projectId>", "event_type_id": "<SUPPLY.id>", "last_no": "<prev + 1>" }],
  "evt_event": { "status": "posted", "doc_no": "<prev + 1>", "posted_by": 1, "posted_at": "<NOW>" },
  "evt_event_line": [
    { "line_no": 1, "base_qty": "120.000000", "stock_effect": "outward" },
    { "line_no": 2, "base_qty": "120.000000", "stock_effect": "inward" }
  ]
}
```

---

### Step 4: Second `SUPPLY` (`createDraft` + `postEvent`)

**Exact Input Values:**
```json
{
  "orgId": "<orgId>",
  "projectId": "<projectId>",
  "typeCode": "SUPPLY",
  "eventDate": "<today>",
  "remarks": "[REC-TEST] supply 2",
  "lines": [
    { "lineType": "SUPPLY_GIVE", "partyId": "<supplier.id>", "resourceId": "<material.id>", "qty": 30, "unitId": "<matUnit>" },
    { "lineType": "SUPPLY_RECEIVE", "partyId": "<conA.id>", "resourceId": "<material.id>", "qty": 30, "unitId": "<matUnit>" }
  ]
}
```

**Database Rows Added (`doc_no = supply1.doc_no + 1`, `conA` stock `+30` → `+150`):**
```json
{
  "evt_event": { "status": "posted", "doc_no": "<supply1.doc_no + 1>", "remarks": "[REC-TEST] supply 2", "posted_by": 1 },
  "evt_event_line": [
    { "line_no": 1, "line_type": "SUPPLY_GIVE", "qty": "30.000000", "base_qty": "30.000000" },
    { "line_no": 2, "line_type": "SUPPLY_RECEIVE", "qty": "30.000000", "base_qty": "30.000000" }
  ]
}
```

---

### Step 5: Post `TRANSFER` A → B (`createDraft` + `postEvent`)

**Exact Input Values:**
```json
{
  "orgId": "<orgId>",
  "projectId": "<projectId>",
  "typeCode": "TRANSFER",
  "eventDate": "<today>",
  "remarks": "[REC-TEST] transfer",
  "lines": [
    { "lineType": "TRANSFER_GIVE", "partyId": "<conA.id>", "resourceId": "<material.id>", "qty": 50, "unitId": "<matUnit>" },
    { "lineType": "TRANSFER_RECEIVE", "partyId": "<conB.id>", "resourceId": "<material.id>", "qty": 50, "unitId": "<matUnit>" }
  ]
}
```

**Database Rows Added (`conA = startA + 100`, `conB = startB + 50`):**
```json
{
  "evt_event": { "status": "posted", "doc_no": "<next TRANSFER doc_no>", "remarks": "[REC-TEST] transfer", "posted_by": 1 },
  "evt_event_line": [
    { "line_no": 1, "line_type": "TRANSFER_GIVE", "party_id": "<conA.id>", "qty": "50.000000", "base_qty": "50.000000" },
    { "line_no": 2, "line_type": "TRANSFER_RECEIVE", "party_id": "<conB.id>", "qty": "50.000000", "base_qty": "50.000000" }
  ]
}
```

---

### Step 6: Post `DAILY_REPORT` (`createDraft` + `postEvent`)

**Exact Input Values:**
```json
{
  "orgId": "<orgId>",
  "projectId": "<projectId>",
  "typeCode": "DAILY_REPORT",
  "eventDate": "<today>",
  "remarks": "[REC-TEST] dpr",
  "headerData": { "weather": "clear", "site_condition": "dry", "notes": "rec test" },
  "lines": [
    { "lineType": "PROGRESS_LINE", "partyId": "<conA.id>", "activityId": "<activity.id>", "locationId": "<location.id>", "qty": 7, "unitId": "<activity.output_unit_id>" },
    { "lineType": "USAGE_MATERIAL", "partyId": "<conA.id>", "resourceId": "<material.id>", "activityId": "<activity.id>", "locationId": "<location.id>", "qty": 5, "unitId": "<matUnit>" },
    { "lineType": "USAGE_LABOUR (if labour exists)", "partyId": "<conA.id>", "resourceId": "<labour.id>", "activityId": "<activity.id>", "locationId": "<location.id>", "qty": 8, "unitId": "<labour.base_unit_id>", "lineData": { "headcount": 1 } }
  ]
}
```

**Database Rows Added (progress `+7`, material usage `+5`, `conA = startA + 95`):**
```json
{
  "evt_event": {
    "status": "posted",
    "doc_no": "<next DAILY_REPORT doc_no>",
    "header_data": { "weather": "clear", "site_condition": "dry", "notes": "rec test" },
    "remarks": "[REC-TEST] dpr",
    "posted_by": 1
  },
  "evt_event_line": [
    { "line_no": 1, "line_type": "PROGRESS_LINE", "qty": "7.000000", "base_qty": "7.000000", "location_id": "<location.id>" },
    { "line_no": 2, "line_type": "USAGE_MATERIAL", "qty": "5.000000", "base_qty": "5.000000", "location_id": "<location.id>" },
    { "line_no": 3, "line_type": "USAGE_LABOUR (optional)", "qty": "8.000000", "base_qty": "8.000000", "line_data": { "headcount": 1 } }
  ]
}
```

---

### Step 7: Post `WRITE_OFF` (`createDraft` + `postEvent`)

**Exact Input Values:**
```json
{
  "orgId": "<orgId>",
  "projectId": "<projectId>",
  "typeCode": "WRITE_OFF",
  "eventDate": "<today>",
  "remarks": "[REC-TEST] loss",
  "lines": [
    {
      "lineType": "LOSS_LINE",
      "partyId": "<conA.id>",
      "resourceId": "<material.id>",
      "qty": 4,
      "unitId": "<matUnit>",
      "lineData": { "loss_reason": "damage" }
    }
  ]
}
```

**Database Rows Added (`conA = startA + 91`):**
```json
{
  "evt_event": { "status": "posted", "doc_no": "<next WRITE_OFF doc_no>", "remarks": "[REC-TEST] loss", "posted_by": 1 },
  "evt_event_line": [
    { "line_no": 1, "line_type": "LOSS_LINE", "qty": "4.000000", "base_qty": "4.000000", "line_data": { "loss_reason": "damage" } }
  ]
}
```

---

### Step 8: Post `DELIVERY` against `SUPPLY` #2 (`createDraft` + `postEvent`)

**Exact Input Values:**
```json
{
  "orgId": "<orgId>",
  "projectId": "<projectId>",
  "typeCode": "DELIVERY",
  "eventDate": "<today>",
  "remarks": "[REC-TEST] delivery",
  "refEventId": "<supply2.id>",
  "lines": [
    {
      "lineType": "DELIVERY_LINE",
      "partyId": "<conA.id>",
      "resourceId": "<material.id>",
      "qty": 10,
      "unitId": "<matUnit>",
      "lineData": { "challan_no": "CH-T1", "vehicle_no": "MH01", "rejected_qty": 0 }
    }
  ]
}
```

**Database Rows Added (no stock change):**
```json
{
  "evt_event": { "status": "posted", "doc_no": "<next DELIVERY doc_no>", "ref_event_id": "<supply2.id>", "remarks": "[REC-TEST] delivery" },
  "evt_event_line": [
    { "line_no": 1, "line_type": "DELIVERY_LINE", "qty": "10.000000", "base_qty": "10.000000", "line_data": { "challan_no": "CH-T1", "vehicle_no": "MH01", "rejected_qty": 0 } }
  ]
}
```

---

### Step 9: Reverse `DELIVERY` then `SUPPLY` #2 (`eventService.reverseEvent`)

**Exact Input Values:**
```json
{
  "deliveryReversal": { "eventId": "<deliveryPosted.id>", "reason": "rec test", "userId": 1, "orgId": "<orgId>" },
  "supply2Reversal": { "eventId": "<supply2.id>", "reason": "wrong qty", "userId": 1, "orgId": "<orgId>" }
}
```

**Database Rows Added / Updated (`conA = startA + 61`):**
```json
{
  "evt_event_updated": [
    { "id": "<deliveryPosted.id>", "status": "reversed", "reversed_by": 1, "reversed_at": "<NOW>" },
    { "id": "<supply2.id>", "status": "reversed", "reversed_by": 1, "reversed_at": "<NOW>" }
  ],
  "evt_event_added": [
    { "status": "posted", "reverses_event_id": "<deliveryPosted.id>", "reason": "rec test", "remarks": "Reversal of DELIVERY #..." },
    { "status": "posted", "reverses_event_id": "<supply2.id>", "reason": "wrong qty", "remarks": "Reversal of SUPPLY #..." }
  ],
  "evt_event_line_added": "Exact positive copies of original lines (qty=10/base_qty=10 for delivery rev; qty=30/base_qty=30 for supply2 rev)"
}
```

---

### Step 10: Correct `WRITE_OFF` (`correctEvent` + `deleteDraft`)

**Exact Input Values:**
```json
{
  "eventId": "<lossPosted.id>",
  "reason": "typo",
  "userId": 1,
  "orgId": "<orgId>"
}
```

**Database Rows Added / Updated (`conA = startA + 65`, `+4` restored):**
```json
{
  "evt_event": [
    { "id": "<lossPosted.id>", "status": "reversed", "reversed_by": 1 },
    { "status": "posted", "reverses_event_id": "<lossPosted.id>", "reason": "typo" },
    { "status": "draft", "remarks": "Correction of WRITE_OFF #... (deleted immediately after check)" }
  ],
  "evt_event_line": [
    { "line_no": 1, "line_type": "LOSS_LINE", "qty": "4.000000", "base_qty": "4.000000" }
  ]
}
```

---

### Step 11: Read & Integrity Verification

```json
{
  "nonPositiveLinesInProject": 0,
  "passbookEqualsStockPosition": true,
  "checkIntegrityViolations": 0,
  "rollback": true
}
```

### Final Quantities per Company (Counted Lines Breakdown)

Only lines where `e.status = 'posted' AND e.reverses_event_id IS NULL` are counted (`countedLineService.js`):

```json
{
  "countedEvents": [
    "SUPPLY #1 (120)",
    "TRANSFER (50)",
    "DAILY_REPORT (progress 7, material usage 5)"
  ],
  "excludedEvents": [
    "SUPPLY #2 (30) -> reversed in Step 9",
    "DELIVERY (10) -> reversed in Step 9",
    "WRITE_OFF (4) -> reversed in Step 10",
    "3 reversal audit events (reverses_event_id IS NOT NULL)",
    "Correction draft (deleted in Step 10)"
  ],
  "finalBalancesByCompany": {
    "conA": {
      "inward": ["+120 (SUPPLY #1)"],
      "deductions": ["-50 (TRANSFER to conB)", "-5 (DAILY_REPORT USAGE_MATERIAL)"],
      "reversedAndExcluded": ["+30 (SUPPLY #2)", "-4 (WRITE_OFF)"],
      "netChange": "+65",
      "finalQty": "startA + 65 (65 if starting from 0)"
    },
    "conB": {
      "inward": ["+50 (TRANSFER from conA)"],
      "deductions": [],
      "netChange": "+50",
      "finalQty": "startB + 50 (50 if starting from 0)"
    },
    "supplier": {
      "inward": [],
      "deductions": ["-120 (SUPPLY #1)"],
      "reversedAndExcluded": ["-30 (SUPPLY #2)"],
      "netChange": "-120",
      "finalQty": "startSupplier - 120 (suppliers allowed negative)"
    }
  },
  "finalProjectTotalsDelta": {
    "progress": "+7",
    "materialUsage": "+5"
  }
}
```

---

## Part 2: 58-Case Integration Suite (`eventTests.js`)

### Seeded Test Fixtures
```json
{
  "organizations": [
    { "id": 9971, "org_code": "EVT_TEST_9971", "org_name": "Event Test Org 1" },
    { "id": 9972, "org_code": "EVT_TEST_9972", "org_name": "Event Test Org 2" }
  ],
  "projects": [
    { "id": 8861, "org_id": 9971, "name": "Event Test Project 1" },
    { "id": 8862, "org_id": 9971, "name": "Event Test Project 2" }
  ],
  "resources": [
    { "code": "EVT-CEM", "kind": "material", "baseUnit": "kg", "conversion": "1 bag = 50 kg" },
    { "code": "EVT-STL", "kind": "material", "baseUnit": "kg" },
    { "code": "EVT-LAB", "kind": "labour", "baseUnit": "hr" },
    { "code": "EVT-EQP", "kind": "equipment", "baseUnit": "hr" },
    { "code": "EVT-ARCH", "kind": "material", "baseUnit": "kg", "note": "archived in Case 20" }
  ],
  "activities": [
    { "code": "EVT-EXC", "name": "Excavation", "outputUnit": "m3" },
    { "code": "EVT-BRK", "name": "Brickwork", "outputUnit": "m3" }
  ],
  "locations": [
    { "name": "Tower A", "children": [{ "name": "Floor 1", "children": ["Flat 101", "Flat 102"] }] },
    { "name": "P2 Tower", "project_id": 8862 }
  ],
  "parties": [
    { "alias": "ppSup", "category": "Supplier", "project": 8861 },
    { "alias": "ppCon1", "category": "Contractor", "project": 8861 },
    { "alias": "ppCon2", "category": "Contractor", "project": 8861 },
    { "alias": "ppP2Con1", "category": "Contractor", "project": 8862 }
  ]
}
```

### Case Groups & Sample Inputs

```json
[
  { "cases": "1-6", "area": "Types & Draft CRUD", "sampleValues": { "supplyQty": 100, "updatedQty": 200, "badDraftLines": 3 }, "expected": "5 event types; EVT_CONCURRENT_EDIT; >=3 validation errors" },
  { "cases": "7-13", "area": "Field, Kind & Schema Validation", "sampleValues": { "badQty": [0, -5], "badLossReason": "aliens", "badWeather": 123 }, "expected": "EVT_LINE_TYPE_NOT_ALLOWED, EVT_FIELD_REQUIRED, EVT_FIELD_FORBIDDEN, EVT_KIND_MISMATCH, EVT_INVALID_DATA" },
  { "cases": "14-23", "area": "Dates, Cap, Scope, Archival & Units", "sampleValues": { "futureDays": 1, "maxLinesPlusOne": 501, "bagSupplyQty": 10, "baseQtyKg": 500 }, "expected": "EVT_DATE_IN_FUTURE, EVT_TOO_MANY_LINES, EVT_SCOPE_MISMATCH, EVT_ARCHIVED_REF, EVT_UNIT_INCOMPATIBLE; base_qty=500 unchanged after conversion change" },
  { "cases": "24-35", "area": "Movement, Supplier Rules, Stock, Loss & Usage", "sampleValues": { "badZeroSum": [10, 20], "transferQty": 100, "overTransfer": 999, "lossOk": 10, "lossOver": 500, "usageMat": 20, "usageLab": 8, "usageEqp": 4 }, "expected": "EVT_NOT_ZERO_SUM, EVT_SOURCE_NOT_SUPPLIER, EVT_SOURCE_IS_SUPPLIER, EVT_INSUFFICIENT_STOCK" },
  { "cases": "36-39", "area": "Delivery Reference & Over-Delivery Cap", "sampleValues": { "del1AcceptedBags": 6, "del1RejectedBags": 1, "del2Bags": 5 }, "expected": "EVT_REF_INVALID, EVT_OVER_DELIVERY, EVT_HAS_DEPENDENTS" },
  { "cases": "40-49", "area": "Progress, Rollbacks, Reversals & Corrections", "sampleValues": { "progressM3": [100, 20, 30], "usageRevHours": 5, "revProgressM3": 40, "correctionM3": 10 }, "expected": "floor rollup=150, rev base_qty=40, EVT_ALREADY_REVERSED, EVT_NOT_REVERSIBLE, EVT_INVALID_DATA, DOC_NO_GAP=0" },
  { "cases": "50-58", "area": "Concurrency, Delete Guards, Triggers, Scoping & Integrity", "sampleValues": { "corruptBaseQty": null }, "expected": "1 winner on concurrent transfer/post; blocked master deletes; trigger blocks direct UPDATE; EVT_NOT_FOUND cross-org; 0 violations then MISSING_BASE_QTY" }
]
```
