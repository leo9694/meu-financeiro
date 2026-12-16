CREATE TABLE bank_seen_postings(
  user_id TEXT NOT NULL REFERENCES users(id),account_id TEXT NOT NULL,transaction_id TEXT NOT NULL,
  PRIMARY KEY(user_id,account_id,transaction_id)
);
INSERT INTO bank_seen_postings
SELECT user_id,account_id,id FROM bank_transactions WHERE status IS NULL OR status='POSTED';

CREATE TABLE bank_triggers(
  id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),title TEXT NOT NULL,
  account_id TEXT,amount INTEGER,description_contains TEXT,repeat INTEGER NOT NULL,
  created_at INTEGER NOT NULL,finished_at INTEGER
);
CREATE INDEX bank_triggers_open ON bank_triggers(user_id,finished_at);

CREATE TABLE bank_notices(
  id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),title TEXT NOT NULL,
  body TEXT NOT NULL,items TEXT NOT NULL,created_at INTEGER NOT NULL,read_at INTEGER
);
CREATE INDEX bank_notices_owner ON bank_notices(user_id,created_at DESC);
CREATE TABLE bank_notice_deliveries(
  notice_id TEXT NOT NULL REFERENCES bank_notices(id),
  subscription_id TEXT NOT NULL REFERENCES push_subscriptions(id) ON DELETE CASCADE,
  PRIMARY KEY(notice_id,subscription_id)
);
