# Customer Complaints Module — API & Frontend Integration Documentation

> **Service360 Complaints Module Specification & Contract Reference**  
> Aligned with PR #47 (Backend API) & PR #80 (Frontend UI Review)  
> Target Architecture: PostgreSQL TypeORM Backend + React 18 / TypeScript Frontend

---

## 1. Overview & Multi-Tenant Design

The Complaints module enables service coordinators and customer support representatives to log, triage, assign, and track customer grievances across both registered (`Existing`) and unauthenticated (`Guest`) customers.

- **Multi-Tenant Isolation**: All operations enforce strict tenancy via `organizationId`. A complaint belonging to organization $A$ cannot be viewed, assigned, updated, or linked to staff/customers of organization $B$.
- **Database Sequence**: Ticket IDs follow an atomic, collision-resistant sequence format (`CMP-10001`, `CMP-10002`, ...).
- **Automated Service Call Linking**: When an agent is assigned to a complaint for an `Existing` customer, the backend atomically creates and synchronizes a linked `CustomerServiceRequest` (`SR-10001`, `SR-10002`, ...).
- **Decoupled Products**: Per business rules, complaints are customer-centric. Linked service requests preserve `customer_product_id: null` unless explicitly associated during downstream fulfillment.

---

## 2. Core Enums & Data Types

### 2.1 Customer Type (`ComplaintCustomerType`)
```typescript
type ComplaintCustomerType = "Existing" | "Guest";
```
- `"Existing"`: Customer must exist in the database with a valid UUID `customerId`.
- `"Guest"`: Direct walk-in or prospective customer without an existing customer record. Requires a valid 10-digit phone number and full name; `customerId` is stored as `null`.

### 2.2 Complaint Priority (`ComplaintPriority`)
```typescript
type ComplaintPriority = "Low" | "Medium" | "High" | "Critical";
```

### 2.3 Complaint Status (`ComplaintStatus`)
```typescript
type ComplaintStatus = "Open" | "Assigned" | "In Progress" | "Resolved" | "Cancelled";
```
- `"Open"`: Newly registered complaint with no field agent assigned (`assignedAgentId: null`).
- `"Assigned"`: Active complaint assigned to an operational staff member (`assignedAgentId` set).
- `"In Progress"`: Field engineer actively diagnosing or executing repairs on-site.
- `"Resolved"`: Grievance resolved and signed off by the customer/technician.
- `"Cancelled"`: Ticket closed or cancelled by customer request.

### 2.4 History Item (`ComplaintHistoryItem`)
```typescript
interface ComplaintHistoryItem {
  status: ComplaintStatus;
  note: string;
  date: string; // ISO Display format: "YYYY-MM-DD HH:mm"
}
```

### 2.5 Complete Complaint DTO (`ComplaintDto`)
```typescript
interface ComplaintDto {
  complaintId: string;           // UUID
  organizationId: string;        // UUID
  complaintNumber: string;       // e.g. "CMP-10010"
  customerType: ComplaintCustomerType;
  customerId?: string | null;    // UUID (null for Guest)
  customerName: string;
  customerPhone: string;
  customerEmail?: string | null;
  customerAddress?: string | null;
  subject: string;
  priority: ComplaintPriority;
  status: ComplaintStatus;
  assignedAgentId?: string | null;   // Staff member UUID (null if unassigned)
  assignedAgentName?: string | null; // Staff display name
  scheduledDate?: string | null;     // Format: "YYYY-MM-DD"
  timeSlot?: string | null;          // e.g. "Morning (09:00 - 12:00)"
  remarks: string;
  serviceRequestId?: string | null;  // Linked CSR UUID
  serviceRequestNumber?: string | null; // Linked CSR number (e.g. "SR-10008")
  history: ComplaintHistoryItem[];
  createdDate: number;           // Unix epoch seconds (bigint)
  updatedDate: number;           // Unix epoch seconds (bigint)
}
```

---

## 3. API Endpoints Specification

### 3.1 List Organization Complaints
- **Endpoint**: `GET /api/complaints`
- **Headers**:
  - `x-organization-id`: `<UUID>` (Mandatory)
  - `x-user-id`: `<UUID>` (Optional)
- **Query Parameters**:
  | Parameter | Type | Required | Default | Description |
  | :--- | :--- | :--- | :--- | :--- |
  | `page` | integer | No | `1` | Page number |
  | `limit` | integer | No | `50` | Records per page (max `100`) |
  | `search` | string | No | `""` | Substring search across ticket number, customer name, phone, or subject |
  | `status` | string | No | `all` | Filter by `ComplaintStatus` |
  | `priority` | string | No | `all` | Filter by `ComplaintPriority` |
  | `customerType`| string | No | `all` | Filter by `"Existing"` or `"Guest"` |
  | `customerId` | UUID | No | `undefined`| Filter by customer UUID |
  | `sortBy` | string | No | `"createdDate"`| Sort field (`createdDate`, `complaintNumber`, `priority`, `status`) |
  | `sortOrder` | string | No | `"DESC"` | `"ASC"` or `"DESC"` |

- **Response (`200 OK`)**:
```json
{
  "success": true,
  "data": [
    {
      "complaintId": "d3b07384-d113-4a4b-9c8e-bf33682de92b",
      "organizationId": "550e8400-e29b-41d4-a716-446655440000",
      "complaintNumber": "CMP-10010",
      "customerType": "Existing",
      "customerId": "65b8a8c5-37ca-479d-b14e-92c99f773463",
      "customerName": "Abhimanyu Maggidi",
      "customerPhone": "9845012345",
      "customerEmail": "customer@example.com",
      "customerAddress": "Hyderabad, Telangana",
      "subject": "Water leak reported from bottom valve",
      "priority": "Medium",
      "status": "Assigned",
      "assignedAgentId": "8f8b17b2-6c23-42e1-88f1-8efad0347311",
      "assignedAgentName": "Kiran Tech",
      "scheduledDate": "2026-11-27",
      "timeSlot": "Morning (09:00 - 12:00)",
      "remarks": "Customer called reporting high pressure leakage",
      "serviceRequestId": "99bb9c1a-7b3b-47e2-8941-a18d18428172",
      "serviceRequestNumber": "SR-10008",
      "history": [
        { "status": "Open", "note": "Complaint registered: Water leak reported", "date": "2026-11-20 10:03" },
        { "status": "Assigned", "note": "Assigned to Kiran Tech (Linked SR: SR-10008)", "date": "2026-11-20 10:03" }
      ],
      "createdDate": 1795132800,
      "updatedDate": 1795132800
    }
  ],
  "pagination": {
    "page": 1,
    "limit": 50,
    "totalCount": 1,
    "totalPages": 1
  }
}
```

---

### 3.2 List Customer Complaints Ledger
- **Endpoint**: `GET /api/complaints/customer/:customerId`
- **Headers**:
  - `x-organization-id`: `<UUID>` (Mandatory)
- **Path Parameters**:
  - `customerId`: UUID of the customer record
- **Description**: Returns all live complaints registered under the given customer ID for display in the Customer Detail Profile Complaints tab.
- **Frontend Optimization**: Protected with in-flight ref lock (`complaintsInFlightRef`) to avoid repeated fetches during tab toggling.

---

### 3.3 Get Single Complaint By ID
- **Endpoint**: `GET /api/complaints/:id`
- **Path Parameters**:
  - `id`: Complaint UUID or Ticket Number (e.g. `CMP-10010`)
- **Response (`200 OK`)**:
```json
{
  "success": true,
  "data": { ...ComplaintDto }
}
```
- **Error (`404 Not Found`)**:
```json
{
  "success": false,
  "message": "Complaint not found or access denied"
}
```

---

### 3.4 Create Complaint
- **Endpoint**: `POST /api/complaints`
- **Payload (`application/json`)**:
```json
{
  "customerType": "Existing",
  "customerId": "65b8a8c5-37ca-479d-b14e-92c99f773463",
  "customerName": "Abhimanyu Maggidi",
  "customerPhone": "9845012345",
  "customerEmail": "customer@example.com",
  "customerAddress": "Flat 402, Sunshine Heights",
  "subject": "Water leak from RO unit",
  "priority": "Medium",
  "assignedAgentId": "8f8b17b2-6c23-42e1-88f1-8efad0347311",
  "assignedAgentName": "Kiran Tech",
  "scheduledDate": "2026-11-27",
  "timeSlot": "Morning (09:00 - 12:00)",
  "remarks": "Unit leaking after routine maintenance"
}
```

#### Validation Rules:
1. `customerName`: Mandatory, non-empty, min 2 characters.
2. `customerPhone`: Mandatory, clean numeric digits must be $\ge 10$ digits.
3. `customerType === "Existing"`: `customerId` is required and must exist in the organization.
4. `customerType === "Guest"`: `customerId` is saved as `null`.
5. `subject`: Mandatory, non-empty.
6. `remarks`: Mandatory, non-empty.
7. `assignedAgentId`: If provided, staff member must exist in the organization.
   - If valid agent assigned and `customerType === "Existing"`, automatically provisions a linked `CustomerServiceRequest` (`SR-100xx`).

---

### 3.5 Update Complaint (Reassignment, Unassignment & Status Transitions)
- **Endpoint**: `PUT /api/complaints/:id`
- **Payload (`application/json`)**:
```json
{
  "subject": "Updated subject",
  "priority": "High",
  "status": "In Progress",
  "assignedAgentId": "8f8b17b2-6c23-42e1-88f1-8efad0347311",
  "assignedAgentName": "Kiran Tech",
  "scheduledDate": "2026-11-28",
  "timeSlot": "Afternoon (12:00 - 15:00)",
  "remarks": "Part arriving tomorrow morning",
  "logNote": "Reassigned visit date to 2026-11-28"
}
```

#### Agent Removal / Unassignment Contract:
To unassign an agent, pass:
```json
{
  "assignedAgentId": null,
  "assignedAgentName": null
}
```
- The backend sets `complaint.assignedAgentId = null` and `complaint.assignedAgentName = null`.
- If the complaint had a linked `CustomerServiceRequest`, its technician is set to `null` and status reverts to `Open`.
- The complaint's status reverts to `"Open"` if it was `"Assigned"`.
- Appends an unassignment log entry to the complaint history.

---

### 3.6 Soft Delete Complaint
- **Endpoint**: `DELETE /api/complaints/:id`
- **Headers**:
  - `x-organization-id`: `<UUID>` (Mandatory)
- **Behavior**: Sets `isDeleted = true`, updates `updatedDate`, and preserves audit trail without removing database records.

---

## 4. Frontend Integration Guidelines

1. **Date & Time Formatting**:
   - Backend returns `createdDate` as epoch seconds (`BIGINT`).
   - Frontend `complaint.service.ts` uses `resolveComplaintCreatedDateTime(dto)` with `toSafeDate()` to format dates into standard Indian notation (e.g. `20 Nov 2026, 10:03 AM`).
   - The registration date will never fall back to `scheduledDate` or `timeSlot`.

2. **Pre-Closed Stage by Default**:
   - `selectedComplaintId` in `CustomerDetailPage.tsx` defaults to `null`.
   - The Registered Complaint Ledger table rows start pre-closed/collapsed by default.

3. **Stale & Duplicate Request Guards**:
   - `complaintsInFlightRef` and `serviceRequestsInFlightRef` prevent concurrent/duplicate requests.
   - `complaintStaffLoadedRef` ensures staff dropdown options are fetched at most once.

4. **Zero Fallback Mock Data**:
   - No mock staff names (`Rahul Sharma`, etc.) are rendered; if the backend returns an empty staff list, `<SelectItem value="" disabled>No active staff members found</SelectItem>` is displayed.
   - SLA display renders `{c.sla || "Not configured"}`.
