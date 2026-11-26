-- Reverts add_invitation_sub.sql. Drops every Sub link and the RSVP source
-- columns (Sub content Invitation rows are NOT deleted by this script).
ALTER TABLE `InvitationRSVP`
  DROP FOREIGN KEY `fk_rsvp_sub`,
  DROP INDEX `idx_rsvp_sub`,
  DROP COLUMN `subTitle`,
  DROP COLUMN `subId`;

DROP TABLE `InvitationSub`;
