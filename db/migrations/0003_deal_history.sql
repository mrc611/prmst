BEGIN;

CREATE TABLE crm.deal_stage_changes (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    deal_id bigint NOT NULL REFERENCES crm.deals (id),
    actor_id bigint NOT NULL REFERENCES crm.users (id),
    previous_stage text NOT NULL,
    next_stage text NOT NULL,
    reason text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX deal_stage_changes_deal_idx ON crm.deal_stage_changes (deal_id, id DESC);

COMMIT;
