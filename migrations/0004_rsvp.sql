-- Invitations: each participant answers yes or no through their own private join link.
-- Existing people (and anyone the admin adds directly) are 'confirmed', so nothing changes for them.
ALTER TABLE participants ADD COLUMN rsvp TEXT NOT NULL DEFAULT 'confirmed';  -- pending | confirmed | declined
ALTER TABLE participants ADD COLUMN invite_token TEXT;
ALTER TABLE participants ADD COLUMN invited_at TEXT;
ALTER TABLE participants ADD COLUMN responded_at TEXT;
ALTER TABLE participants ADD COLUMN invite_error TEXT;
-- Same double-send guard as assignments: an invite run claims its rows first.
ALTER TABLE participants ADD COLUMN sending_by TEXT;
ALTER TABLE participants ADD COLUMN sending_at TEXT;
CREATE UNIQUE INDEX participants_invite_token ON participants (invite_token);

-- Settings for the join page. Both default to off: the admin sets nicknames and photos.
ALTER TABLE event ADD COLUMN allow_nickname INTEGER NOT NULL DEFAULT 0;
ALTER TABLE event ADD COLUMN allow_photo INTEGER NOT NULL DEFAULT 0;
