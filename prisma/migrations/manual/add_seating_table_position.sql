-- Seating chart, Layout view: where each table sits on the floor plan.
-- NULL = not placed yet (the web lays such tables out automatically).
-- Units are the table drawing's own (an ordinary table is 100 x 100).
-- Additive and nullable: safe to apply before the API that uses it deploys.
ALTER TABLE `InvitationSeatingTable`
  ADD COLUMN `posX` INT NULL AFTER `order`,
  ADD COLUMN `posY` INT NULL AFTER `posX`;
