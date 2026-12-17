BEGIN;

CREATE TABLE crm.party_cache (
    inn text PRIMARY KEY,
    fields jsonb NOT NULL,
    expires_at timestamptz NOT NULL
);

CREATE INDEX deals_primary_owner_idx ON crm.deals (primary_contact_id, owner_id) WHERE archived_at IS NULL;

-- The primary contact is visible to the assignee even when a different
-- employee owns the contact. This does not grant access to other deals.
CREATE VIEW crm.contact_access AS
    SELECT id AS contact_id, owner_id FROM crm.contacts WHERE archived_at IS NULL
    UNION ALL
    SELECT primary_contact_id, owner_id FROM crm.deals WHERE archived_at IS NULL;

COMMIT;
