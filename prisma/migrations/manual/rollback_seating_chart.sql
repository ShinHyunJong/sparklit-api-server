-- Rollback for add_seating_chart.sql.
-- Drop the FK before the UNIQUE key (the FK depends on that index).
ALTER TABLE `InvitationSeatAssignment` DROP FOREIGN KEY `fk_seat_assignment_rsvp`;
ALTER TABLE `InvitationSeatAssignment` DROP INDEX `uk_seat_person`;
ALTER TABLE `InvitationSeatAssignment` DROP COLUMN `personIndex`;
ALTER TABLE `InvitationSeatAssignment` DROP COLUMN `rsvpId`;
ALTER TABLE `InvitationSeatingTable` DROP COLUMN `shape`;

-- Restoring NOT NULL on guestGroupId: rows with `guestGroupId IS NULL` must be
-- deleted first (DELETE FROM `InvitationSeatAssignment` WHERE `guestGroupId` IS NULL;),
-- otherwise this statement fails.
-- ALTER TABLE `InvitationSeatAssignment` MODIFY COLUMN `guestGroupId` INT UNSIGNED NOT NULL;
