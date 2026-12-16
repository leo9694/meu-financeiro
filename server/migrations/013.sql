CREATE TABLE linked_ledger_accounts(
  user_id TEXT NOT NULL REFERENCES users(id),
  bank_account_id TEXT NOT NULL,
  account_id TEXT NOT NULL UNIQUE REFERENCES accounts(id),
  PRIMARY KEY(user_id,bank_account_id)
);
