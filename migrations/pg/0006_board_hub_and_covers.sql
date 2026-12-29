-- Board cover/company logo image, pinned board links, and connected board IDs
ALTER TABLE boards ADD COLUMN cover_image TEXT;
ALTER TABLE boards ADD COLUMN links_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE boards ADD COLUMN related_board_ids_json TEXT NOT NULL DEFAULT '[]';
