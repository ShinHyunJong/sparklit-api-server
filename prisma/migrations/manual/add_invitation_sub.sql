-- DO NOT RUN without user approval: sparklit-dev is production.
--
-- Adds group invitations (InvitationSub) and records which Sub an RSVP came
-- from. Additive only: no existing column or row changes.
--
-- Run via:
--   npx prisma db execute --file prisma/migrations/manual/add_invitation_sub.sql --schema=./prisma/schema.prisma
-- Rollback: rollback_invitation_sub.sql

CREATE TABLE `InvitationSub` (
  `id`                  INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `invitationId`        INT UNSIGNED NOT NULL,
  `contentInvitationId` INT UNSIGNED NOT NULL,
  `title`               VARCHAR(100) NOT NULL,
  `hiddenPlaceIds`      JSON NULL,
  `hiddenPlaceTimeIds`  JSON NULL,
  `order`               INT UNSIGNED NOT NULL DEFAULT 0,
  `createdAt`           DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt`           DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `uk_sub_content_invitation` (`contentInvitationId`),
  INDEX `idx_sub_invitation_order` (`invitationId`, `order`),
  CONSTRAINT `fk_sub_invitation`
    FOREIGN KEY (`invitationId`) REFERENCES `Invitation`(`id`)
    ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT `fk_sub_content_invitation`
    FOREIGN KEY (`contentInvitationId`) REFERENCES `Invitation`(`id`)
    ON DELETE CASCADE ON UPDATE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE `InvitationRSVP`
  ADD COLUMN `subId`    INT UNSIGNED NULL,
  ADD COLUMN `subTitle` VARCHAR(100) NULL,
  ADD INDEX `idx_rsvp_sub` (`subId`),
  ADD CONSTRAINT `fk_rsvp_sub`
    FOREIGN KEY (`subId`) REFERENCES `InvitationSub`(`id`)
    ON DELETE SET NULL ON UPDATE NO ACTION;
