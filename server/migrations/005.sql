CREATE TABLE bank_classifications(
  user_id TEXT NOT NULL REFERENCES users(id),
  account_id TEXT NOT NULL,
  transaction_id TEXT NOT NULL,
  category_id TEXT REFERENCES categories(id),
  behavior TEXT CHECK(behavior IN ('variable','fixed','recurring','exceptional')),
  note TEXT,
  treatment TEXT CHECK(treatment IN ('expense','transfer','income')),
  PRIMARY KEY(user_id,account_id,transaction_id)
);
CREATE TABLE bank_classification_rules(
  user_id TEXT NOT NULL REFERENCES users(id),
  account_id TEXT NOT NULL,
  pattern TEXT NOT NULL,
  direction TEXT NOT NULL CHECK(direction IN ('in','out')),
  amount INTEGER NOT NULL DEFAULT 0 CHECK(amount>=0),
  start_date TEXT NOT NULL,
  category_id TEXT REFERENCES categories(id),
  behavior TEXT CHECK(behavior IN ('variable','fixed','recurring','exceptional')),
  treatment TEXT CHECK(treatment IN ('expense','transfer','income')),
  PRIMARY KEY(user_id,account_id,pattern,direction,amount)
);
