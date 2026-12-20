-- 0009: single-user product (DECISIONS D51). Every account keeps only its personal space.
-- New or changed tenant rows must be personal. NOT VALID leaves existing rows unchecked; the application
-- no longer lists or opens enterprise workspaces, and their service tokens stop working.
ALTER TABLE tenants ADD CONSTRAINT tenants_personal_only CHECK (mode = 'personal') NOT VALID;

-- Free the seed app so it can be registered to a personal space (integrations.kind is unique).
-- Only the registry rows go: they are recreated from the verified manifest on registration.
DELETE FROM integrations WHERE tenant_id IN (SELECT id FROM tenants WHERE mode <> 'personal');
