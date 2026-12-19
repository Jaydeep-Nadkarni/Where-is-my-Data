# Where is my Data — Claude Code Project Instructions

## 1. Project Overview

**Project Name:** Where is my data? 
**Category:** Privacy Intelligence, Governance and Security Platform

Where is my data? is a unified privacy monitoring, governance, and security intelligence ecosystem consisting of three applications:

1. **Browser Extension** — Monitors website connections, trackers, privacy policies, and browser-level privacy risks.
2. **Web Dashboard** — Provides privacy insights, consent management, data governance, erasure workflows, incident monitoring, and analytics.
3. **Desktop Application** — Monitors device-level network activity, application connections, and suspicious data-transfer behaviour.

The platform supports two operating modes:

- **Personal Mode:** Helps individuals understand and manage their online privacy.
- **Enterprise Mode:** Helps organisations monitor and govern personal-data collection, processing, storage, sharing, retention, and deletion.

The competition problem statement and acceptance criteria are the primary product requirements. Do not replace them with assumptions.

---

## 2. Core Engineering Principles

Follow these principles throughout development:

- Build a functional product, not a static demonstration.
- Use real databases and real application integrations.
- Preserve and integrate the provided seed application.
- Never invent existing APIs, database fields, routes, or application behaviour.
- Inspect the repository before modifying existing code.
- Prefer modular, maintainable, testable implementations.
- Prioritise security, correctness, and reliability over development speed.
- Keep personal and enterprise data properly isolated.
- Clearly distinguish implemented, simulated, inferred, and verified functionality.
- Do not claim legal compliance or complete visibility into encrypted traffic.
- Do not use AI as the authority for security-critical decisions.

## 3. Technology Stack

Use the following stack unless repository constraints or documented architectural decisions justify a change.

### Frontend

- React
- Vite
- JavaScript and JSX — do not use TypeScript or TSX unless explicitly approved.
- Tailwind CSS
- Lucide React
- Recharts
- React Flow where diagrams or data-lineage visualisation are required.
- Framer Motion where animation adds meaningful value.

### Backend

- Node.js
- Express.js
- JavaScript
- PostgreSQL
- Redis
- BullMQ for background jobs
- Socket.IO for real-time updates

### Browser Extension

- Chrome Manifest V3
- JavaScript
- React for popup and extension pages where appropriate
- Background service worker
- Chrome extension APIs
- Browser storage APIs

### Desktop Application

- Electron
- React
- Secure IPC
- Separate monitoring agent where privileged operating-system access is required.

### AI and Machine Learning

- Python
- FastAPI
- Scikit-learn
- NLP models
- Hugging Face ecosystem where appropriate
- LLM integration with structured outputs and validation.

### Infrastructure

- Docker
- Docker Compose
- Nginx
- Git
- Environment variables
- PostgreSQL and Redis services

### Seed Application

The supplied seed application may use Python, SQLite, JSON files, logs, and other existing storage mechanisms.

Do not rewrite it simply to fit the preferred stack. Build adapters and integration hooks around its verified existing architecture.

---

## 4. Repository Architecture

Maintain a modular monorepo structure.

```text
PRIVARA/
├── CLAUDE.md
├── README.md
├── .gitignore
├── .env.example
│
├── docs/
│   ├── PRODUCT_REQUIREMENTS.md
│   ├── SYSTEM_ARCHITECTURE.md
│   ├── DATABASE_DESIGN.md
│   ├── API_SPECIFICATION.md
│   ├── SECURITY_MODEL.md
│   ├── AI_ML_DESIGN.md
│   ├── IMPLEMENTATION_ROADMAP.md
│   ├── IMPLEMENTATION_STATUS.md
│   └── DECISIONS.md
│
├── seed-app/
│
├── apps/
│   ├── dashboard/
│   ├── extension/
│   └── desktop/
│
├── backend/
│   ├── src/
│   │   ├── config/
│   │   ├── middleware/
│   │   ├── modules/
│   │   ├── services/
│   │   ├── adapters/
│   │   ├── jobs/
│   │   ├── events/
│   │   └── utils/
│   └── tests/
│
├── ml-engine/
│   ├── api/
│   ├── models/
│   ├── pipelines/
│   ├── classifiers/
│   └── tests/
│
├── packages/
│   ├── shared/
│   └── schemas/
│
├── infrastructure/
│   ├── docker/
│   └── nginx/
│
└── tests/
    ├── integration/
    ├── security/
    └── e2e/
```

Create or modify directories only when needed. Do not generate empty placeholder modules without a clear purpose.

---

## 5. Backend Modules

Organise the backend into independent domain modules:

- Authentication and authorisation
- Tenant management
- Device management
- Consent management
- Audit logging
- Data discovery and lineage
- Data erasure
- Retention management
- Incident management
- Network telemetry
- Website intelligence
- Privacy policy analysis
- Risk assessment
- Analytics
- Notifications

Keep business logic separate from HTTP controllers, database access, and external integrations.

Use service and repository layers where they improve separation of responsibilities.

---

## 6. Consent Management

Consent must be specific to both data fields and processing purposes.

Requirements:

- Each purpose must have an independent consent state.
- Each personal-data field must have an independent consent state.
- No bundled consent.
- Granting and withdrawing consent must be equally accessible.
- Withdrawal must immediately prevent the corresponding application operation.
- All consent changes must generate tamper-evident audit events.

Implement server-side consent enforcement.

Do not rely on frontend checks.

Maintain an append-only consent event history with:

- Subject identifier
- Purpose
- Data fields
- Action
- Timestamp
- Notice version
- Actor
- Relevant application context

Use hash chaining or another documented tamper-evidence mechanism.

Test the following:

1. Grant consent.
2. Execute the permitted operation.
3. Withdraw consent.
4. Attempt the same operation.
5. Verify that the operation is blocked.
6. Verify the audit history.

---

## 7. Data Discovery, Lineage and Erasure

PRIVARA must discover personal data across multiple actual storage layers.

Potential storage adapters:

- SQLite
- PostgreSQL
- JSON files
- Application logs
- Cache
- Registered backups

First inspect the seed application and identify its actual storage locations.

Maintain a storage registry containing:

- Storage identifier
- Storage type
- Location
- Personal-data fields
- Subject identifier mapping
- Discovery method
- Erasure strategy
- Verification status

### Erasure workflow

Implement:

1. Erasure request creation.
2. Identity verification.
3. Data discovery.
4. Dependency analysis.
5. Retention and legal-hold assessment.
6. Advance notification where scheduled expiry requires it.
7. Erasure or anonymisation.
8. Post-erasure verification.
9. Certificate generation.

Requirements:

- Support on-demand erasure.
- Support scheduled retention expiry.
- Preserve non-personal records where appropriate.
- Preserve valid database relationships.
- Avoid deleting records based on uncertain identity matches.
- Make operations idempotent and retry-safe.
- Record failed or unverified storage locations.
- Generate an erasure certificate describing what was actually processed.

Never claim that data was erased from a third-party system unless that system confirms the action.

---

## 8. Breach and Security Intelligence

Detect suspicious activities such as:

- Unauthorised bulk access.
- Unusual exports.
- Excessive access to sensitive fields.
- Unusual access patterns.
- Suspicious privileged operations.
- Unexpected data-transfer behaviour.

For each incident, preserve evidence such as:

- Actor
- Source
- Timestamp
- Resource
- Fields accessed
- Number of records
- Affected data subjects
- Detection reason
- Confidence
- Investigation status

Incident lifecycle:

```text
DETECTED
   ↓
TRIAGE
   ↓
INVESTIGATING
   ↓
CONFIRMED / FALSE_POSITIVE
   ↓
CONTAINMENT
   ↓
RESOLVED
```

Clearly distinguish suspicious activity from a confirmed breach.

Provide:

- Plain-language alert drafts.
- Affected-person and affected-field summaries.
- Structured regulator incident report drafts.
- Evidence and investigation history.

Human review must be required before an incident is confirmed or external notifications are sent.

---

## 9. Browser Extension

The extension should:

- Observe browser network requests where supported by available APIs.
- Identify destination domains.
- Identify first-party and third-party connections.
- Classify known tracker domains.
- Record timestamps and available request metadata.
- Discover privacy policy URLs.
- Analyse privacy policies.
- Compare declared practices with observed connections.
- Display privacy insights and risk indicators.

Use evidence levels:

- **Level 1:** Destination connection observed.
- **Level 2:** Data category inferred from available evidence.
- **Level 3:** Actual field observed in an accessible and authorised payload.

Never represent an inference as a directly observed fact.

Security requirements:

- Never collect passwords.
- Never collect authentication tokens.
- Never collect sensitive authorisation headers.
- Minimise raw telemetry collection.
- Provide clear monitoring controls.
- Respect browser permissions.

Do not claim that the extension can inspect all HTTPS request payloads.

---

## 10. Desktop Application

The desktop application should monitor available device-level network metadata.

Where technically supported, collect:

- Process identity
- Destination IP
- Domain
- Port
- Protocol
- Timestamp
- Traffic volume
- Connection frequency

Investigate Windows-specific mechanisms such as ETW or Windows Filtering Platform when process-level monitoring is required.

Use a separate privileged monitoring agent if necessary.

Electron security requirements:

- Enable context isolation.
- Disable Node integration in untrusted renderer processes.
- Use secure IPC.
- Validate IPC messages.
- Apply least-privilege permissions.
- Never expose unrestricted operating-system functionality to the renderer.

Do not claim that ordinary network metadata reveals encrypted HTTPS content.

Provide user controls for monitoring and device revocation.

---

## 11. Privacy Policy Intelligence and AI

Build a pipeline:

```text
Policy URL
    ↓
Safe Document Discovery
    ↓
HTML / PDF Extraction
    ↓
Text Normalisation
    ↓
AI Clause Extraction
    ↓
Structured Validation
    ↓
Evidence Mapping
    ↓
Observed vs Declared Comparison
    ↓
Privacy Report
```

Extract information about:

- Data collection
- Processing purposes
- Third-party sharing
- Retention periods
- Deletion procedures
- Consent withdrawal
- Cookies and trackers
- International transfers
- Security statements

Every extracted claim must retain:

- Source URL
- Source excerpt
- Document version or hash
- Confidence
- Verification status

Treat downloaded web content as untrusted input. Protect against prompt injection and SSRF.

### AI/ML responsibilities

Use deterministic code for:

- Consent enforcement.
- Erasure execution.
- Affected-subject calculation.
- Authorisation.
- Audit integrity.

Use AI/ML for:

- Privacy clause extraction.
- Purpose classification.
- Domain classification.
- Plain-language explanations.
- Risk prioritisation.
- Anomaly detection.

Potential ML approaches:

- Curated domain registry and rules for tracker classification.
- Isolation Forest and statistical baselines for anomaly detection.
- NLP models for policy classification.
- Structured-output LLMs for clause extraction.

Do not claim high model accuracy without a labelled evaluation dataset.

---

## 12. Dashboard

Build a professional, responsive interface.

Primary navigation:

- Overview
- Personal Privacy
- Websites and Trackers
- Privacy Policies
- Consent Management
- Data Lineage
- Erasure Management
- Security Monitoring
- Incidents
- AI Intelligence
- Devices
- Settings

Support personal and enterprise modes with appropriate access controls.

Dashboard requirements:

- Real database-backed metrics.
- Live updates where supported.
- Consent status.
- Erasure history.
- Incident history.
- Risk indicators.
- Data lineage visualisation.
- Evidence-backed reports.

Clearly label simulated, inferred, and confirmed information.

Do not use hardcoded dashboard metrics as if they were real.

### UI standards

- Professional, minimal visual design.
- Prefer clean dark or neutral interfaces.
- Use Lucide icons rather than emojis.
- Maintain consistent spacing, typography, and component patterns.
- Avoid unnecessary gradients, decorative effects, and excessive animation.
- Use reusable components.
- Ensure responsive layouts.
- Prioritise accessibility and usability.

---

## 13. Security Requirements

Implement security as a core architectural concern.

Include:

- Authentication.
- Role-based access control.
- Tenant isolation.
- Input validation.
- Parameterised database queries.
- Rate limiting.
- Secure session handling.
- Secret management.
- Encryption in transit.
- Appropriate encryption at rest.
- Tamper-evident audit records.
- Device revocation.
- Secure file handling.
- SSRF protection.
- CSRF protection where applicable.
- Content Security Policy.
- Dependency auditing.

Never commit credentials, API keys, tokens, private keys, or production database credentials.

Use `.env.example` for documented environment variables.

Use synthetic data for development and competition demonstrations.

---

## 14. Testing Requirements

Every critical feature must have tests.

Prioritise:

### Consent

- Purpose-specific consent.
- Field-specific consent.
- Withdrawal enforcement.
- Concurrent requests.
- Audit integrity.

### Erasure

- Multiple storage layers.
- Identity matching.
- Referential integrity.
- Partial failures.
- Retry behaviour.
- Certificate verification.

### Breach

- Bulk access detection.
- Export detection.
- Affected-subject accuracy.
- False positives.
- Incident lifecycle.

### Extension and Desktop

- Permission handling.
- Telemetry accuracy.
- Monitoring pause and resume.
- Data minimisation.
- Failure handling.

### Security

- Authentication bypass.
- Tenant isolation.
- Authorisation failures.
- Input validation.
- SSRF.
- Secret exposure.

Do not mark a feature complete merely because the UI renders.

---

## 15. Development Workflow

Work incrementally.

### Phase 0 — Repository Inspection

Before implementing anything:

1. Inspect the complete repository.
2. Read all README and setup documentation.
3. Inspect the seed application's source.
4. Identify its actual APIs and routes.
5. Inspect the SQLite schema and foreign keys.
6. Identify JSON files, logs, exports, backups, and caches.
7. Identify the actual data flow.
8. Identify existing authentication and security mechanisms.
9. Map integration points.
10. Identify missing requirements.

Produce documentation and a clear implementation plan.

Do not perform destructive changes during this phase.

### Phase 1 — Foundation

- Repository setup.
- Backend structure.
- Database configuration.
- Migrations.
- Authentication.
- Tenant architecture.
- API standards.

### Phase 2 — Core Governance

- Consent.
- Audit logging.
- Data discovery.
- Data lineage.
- Erasure.
- Retention.

### Phase 3 — Security Intelligence

- Event collection.
- Anomaly detection.
- Incident management.
- Affected-subject identification.
- Report generation.

### Phase 4 — Frontend

- Dashboard.
- Personal mode.
- Enterprise mode.
- Live updates.
- Data visualisation.

### Phase 5 — Browser Extension

- Manifest V3.
- Request observation.
- Tracker classification.
- Policy intelligence.
- Dashboard integration.

### Phase 6 — Desktop Application

- Electron setup.
- Monitoring agent.
- Process-to-connection mapping.
- Secure IPC.
- Dashboard integration.

### Phase 7 — AI/ML

- Domain classification.
- Policy extraction.
- Anomaly detection.
- Model evaluation.
- Risk intelligence.

### Phase 8 — Integration and Validation

- End-to-end testing.
- Security testing.
- Performance testing.
- Failure handling.
- Documentation.
- Competition demonstration preparation.

Integrate components continuously. Do not postpone integration until the final phase.

---

## 16. Documentation Maintenance

Maintain the following documents:

- `PRODUCT_REQUIREMENTS.md`
- `SYSTEM_ARCHITECTURE.md`
- `DATABASE_DESIGN.md`
- `API_SPECIFICATION.md`
- `SECURITY_MODEL.md`
- `AI_ML_DESIGN.md`
- `IMPLEMENTATION_ROADMAP.md`
- `IMPLEMENTATION_STATUS.md`
- `DECISIONS.md`

Update documentation whenever an architectural or implementation decision changes.

`IMPLEMENTATION_STATUS.md` must track:

- Completed features.
- Pending features.
- Known bugs.
- Test results.
- Current limitations.
- Next implementation tasks.

Never document a feature as complete unless it has been implemented and tested.

### STATUS.md (owner's standing rule)

Keep `STATUS.md` at the repository root as the short, current summary of the project. Update it in the same commit as every change: what works, last test results, open questions, known limits, and one change-log line. `docs/IMPLEMENTATION_STATUS.md` keeps the detailed evidence.

---

## 17. Rules for Claude Code

1. Read this file before starting work.
2. Inspect existing code before editing it.
3. Do not overwrite working implementations without justification.
4. Do not delete or modify seed data destructively.
5. Do not invent routes, schemas, or external service behaviour.
6. Explain significant architectural decisions.
7. Implement one logical module at a time.
8. Write tests alongside critical functionality.
9. Run relevant tests after changes.
10. Report exactly which files were changed.
11. Report commands executed and their results.
12. Identify incomplete work and limitations honestly.
13. Keep code readable and modular.
14. Avoid unnecessary dependencies.
15. Do not generate the entire platform in one uncontrolled operation.

For major changes, explain:

- Objective.
- Files and modules affected.
- Architectural reasoning.
- Security implications.
- Database implications.
- Tests required.
- Remaining risks.

If a requirement is ambiguous, inspect available evidence first. If it remains ambiguous and materially affects architecture or destructive behaviour, ask before proceeding.

---

## 18. First Task

**Your first task is repository inspection, not full product implementation.**

Inspect the existing project and supplied seed application.

Generate:

1. Repository inventory.
2. Existing application architecture.
3. Database schema report.
4. Storage and data-lineage inventory.
5. Existing API and route inventory.
6. Authentication and security assessment.
7. Competition requirement gap analysis.
8. Recommended integration architecture.
9. Proposed final repository structure.
10. Phased implementation roadmap.
11. Technical risks and dependencies.

Create or update the relevant documentation files.

Preserve the seed application's original functionality and data.

Do not perform destructive database migrations, erase original records, replace the seed application, or make major irreversible changes without explicit approval.

After completing the inspection, present the findings, proposed architecture, risks, and recommended next steps. Wait for approval before proceeding with major implementation.

**Primary objective: Build PRIVARA as a working, secure, evidence-driven privacy intelligence and governance platform — not merely a visually impressive prototype.**