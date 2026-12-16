ALTER TABLE rules ADD COLUMN account_scope TEXT NOT NULL DEFAULT 'all' CHECK(account_scope IN ('all','benefits'));
