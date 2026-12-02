-- DO NOT RUN without user approval: sparklit-dev is production.
--
-- Guest management: name parts on guests and RSVPs, and a manual link from a
-- guest to a person in an RSVP. Additive only: no existing column or row
-- changes.
--
-- Run via:
--   npx prisma db execute --file prisma/migrations/manual/add_guest_management.sql --schema=./prisma/schema.prisma
-- Rollback: rollback_guest_management.sql

ALTER TABLE `InvitationRSVP`
  ADD COLUMN `firstName`     VARCHAR(50) NULL,
  ADD COLUMN `middleName`    VARCHAR(50) NULL,
  ADD COLUMN `lastName`      VARCHAR(50) NULL,
  ADD COLUMN `companionList` JSON NULL;

ALTER TABLE `InvitationGuestGroup`
  ADD COLUMN `firstName`            VARCHAR(50) NULL,
  ADD COLUMN `middleName`           VARCHAR(50) NULL,
  ADD COLUMN `lastName`             VARCHAR(50) NULL,
  ADD COLUMN `linkedRsvpId`         INT UNSIGNED NULL,
  ADD COLUMN `linkedAs`             VARCHAR(10) NULL,
  ADD COLUMN `linkedCompanionIndex` INT NULL,
  ADD COLUMN `rejectedMatches`      JSON NULL,
  ADD INDEX `idx_guest_linked_rsvp` (`linkedRsvpId`),
  ADD CONSTRAINT `fk_guest_linked_rsvp`
    FOREIGN KEY (`linkedRsvpId`) REFERENCES `InvitationRSVP`(`id`)
    ON DELETE SET NULL ON UPDATE NO ACTION;
