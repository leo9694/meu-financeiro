ALTER TABLE categories ADD COLUMN visible_in_spending INTEGER NOT NULL DEFAULT 0 CHECK(visible_in_spending IN (0,1));
