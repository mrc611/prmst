BEGIN;
-- Tunnels (closing stages) are configurable: "Выиграна", "Отказ" and any
-- custom tunnel added in the stage editor. A deal is closed when it lands in
-- a tunnel, and the application writes closed_at. The original constraint
-- tied closing to the two built-in keys, so custom tunnels could not close.
ALTER TABLE crm.deals DROP CONSTRAINT deals_check;
ALTER TABLE crm.deals ADD CONSTRAINT deals_check
  CHECK (closed_at IS NOT NULL OR stage NOT IN ('won', 'lost'));
COMMIT;
