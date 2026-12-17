BEGIN;

CREATE TABLE crm.contact_imports (
    content_hash bytea PRIMARY KEY,
    actor_id bigint NOT NULL REFERENCES crm.users (id),
    created_at timestamptz NOT NULL DEFAULT now()
);

COMMIT;
