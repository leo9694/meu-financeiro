ALTER TABLE plans RENAME TO plans_before_bank;
CREATE TABLE plans(
  id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),
  account_id TEXT REFERENCES accounts(id),kind TEXT NOT NULL,description TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK(amount>0),category_id TEXT REFERENCES categories(id),
  date TEXT NOT NULL,frequency TEXT NOT NULL,interval_days INTEGER NOT NULL,
  estimated INTEGER NOT NULL DEFAULT 0,active INTEGER NOT NULL DEFAULT 1,
  end_date TEXT,occurrences INTEGER CHECK(occurrences IS NULL OR occurrences>0),
  bank_account_id TEXT,CHECK((account_id IS NULL)<>(bank_account_id IS NULL))
);
INSERT INTO plans(id,user_id,account_id,kind,description,amount,category_id,date,frequency,interval_days,estimated,active,end_date,occurrences)
SELECT id,user_id,account_id,kind,description,amount,category_id,date,frequency,interval_days,estimated,active,end_date,occurrences
FROM plans_before_bank;
DROP TABLE plans_before_bank;
CREATE INDEX plans_owner ON plans(user_id,active,date);

CREATE TABLE bank_plan_payments(
  user_id TEXT NOT NULL REFERENCES users(id),plan_id TEXT NOT NULL REFERENCES plans(id),
  due_date TEXT NOT NULL,account_id TEXT NOT NULL,transaction_id TEXT NOT NULL,paid_date TEXT NOT NULL,
  PRIMARY KEY(user_id,plan_id,due_date),
  UNIQUE(user_id,account_id,transaction_id)
);
