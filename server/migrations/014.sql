ALTER TABLE snapshots ADD COLUMN applied_after_tx INTEGER;
ALTER TABLE transactions ADD COLUMN balance_sequence INTEGER;
