-- DO NOT RUN without user approval: sparklit-dev is production.
-- Reverts add_guest_management.sql. Drops the name parts and manual links.

ALTER TABLE `InvitationGuestGroup`
  DROP FOREIGN KEY `fk_guest_linked_rsvp`,
  DROP INDEX `idx_guest_linked_rsvp`,
  DROP COLUMN `firstName`,
  DROP COLUMN `middleName`,
  DROP COLUMN `lastName`,
  DROP COLUMN `linkedRsvpId`,
  DROP COLUMN `linkedAs`,
  DROP COLUMN `linkedCompanionIndex`,
  DROP COLUMN `rejectedMatches`;

ALTER TABLE `InvitationRSVP`
  DROP COLUMN `firstName`,
  DROP COLUMN `middleName`,
  DROP COLUMN `lastName`,
  DROP COLUMN `companionList`;
