CREATE TABLE bank_links(
  user_id TEXT NOT NULL REFERENCES users(id),
  item_id TEXT NOT NULL,
  label TEXT NOT NULL,
  collected_at TEXT,
  checked_at INTEGER,
  error TEXT,
  PRIMARY KEY(user_id,item_id)
);
CREATE TABLE bank_accounts(
  user_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  currency_code TEXT NOT NULL,
  balance INTEGER,
  PRIMARY KEY(user_id,id),
  FOREIGN KEY(user_id,item_id) REFERENCES bank_links(user_id,item_id) ON DELETE CASCADE
);
CREATE TABLE bank_transactions(
  user_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  id TEXT NOT NULL,
  date TEXT NOT NULL,
  description TEXT NOT NULL,
  amount INTEGER NOT NULL,
  direction TEXT NOT NULL,
  status TEXT,
  currency_code TEXT NOT NULL,
  PRIMARY KEY(user_id,account_id,id),
  FOREIGN KEY (user_id,account_id) REFERENCES bank_accounts(user_id,id) ON DELETE CASCADE
);
CREATE INDEX bank_transactions_statement ON bank_transactions(user_id,account_id,date DESC,id DESC);
