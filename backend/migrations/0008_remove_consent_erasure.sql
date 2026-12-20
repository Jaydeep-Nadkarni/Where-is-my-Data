-- 0008: the owner chose to remove consent management, erasure and retention entirely (DECISIONS D50).
-- Forward-only: earlier migrations are left unchanged so history stays verifiable; git keeps the old code.
-- Audit events about past consent and erasure actions stay in audit_events (append-only, hash-chained).
DROP TABLE IF EXISTS notifications;
DROP TABLE IF EXISTS retention_schedules;
DROP TABLE IF EXISTS erasure_certificates;
DROP TABLE IF EXISTS erasure_actions;
DROP TABLE IF EXISTS erasure_requests;
DROP TABLE IF EXISTS consent_decisions;
DROP TABLE IF EXISTS consent_records;
DROP TABLE IF EXISTS consent_purposes;
