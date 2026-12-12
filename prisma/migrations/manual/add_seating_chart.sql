ALTER TABLE `InvitationSeatingTable`
  ADD COLUMN `shape` VARCHAR(10) NOT NULL DEFAULT 'round';

ALTER TABLE `InvitationSeatAssignment`
  MODIFY COLUMN `guestGroupId` INT UNSIGNED NULL,
  ADD COLUMN `rsvpId` INT UNSIGNED NULL,
  ADD COLUMN `personIndex` INT NULL,
  ADD UNIQUE KEY `uk_seat_person` (`rsvpId`, `personIndex`),
  ADD CONSTRAINT `fk_seat_assignment_rsvp` FOREIGN KEY (`rsvpId`)
    REFERENCES `InvitationRSVP` (`id`) ON DELETE CASCADE ON UPDATE NO ACTION;
