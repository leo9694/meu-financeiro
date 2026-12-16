ALTER TABLE bank_transactions ADD COLUMN operation_type TEXT;
ALTER TABLE bank_transactions ADD COLUMN category TEXT;
ALTER TABLE bank_transactions ADD COLUMN reference TEXT;
ALTER TABLE bank_links ADD COLUMN details_version INTEGER NOT NULL DEFAULT 0;
UPDATE bank_links SET checked_at=NULL;
