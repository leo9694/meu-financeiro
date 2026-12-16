ALTER TABLE plans ADD COLUMN end_date TEXT;
ALTER TABLE plans ADD COLUMN occurrences INTEGER CHECK(occurrences IS NULL OR occurrences > 0);
