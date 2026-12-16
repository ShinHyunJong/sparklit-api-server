-- Seating chart, Layout view: which way each table, stage or entrance faces.
-- Degrees clockwise, 0-359.
-- Additive with a default: safe to apply before the API that uses it deploys.
-- Apply it BEFORE that deploy: the new API reads this column on every list.
ALTER TABLE `InvitationSeatingTable`
  ADD COLUMN `rotation` INT NOT NULL DEFAULT 0 AFTER `posY`;
