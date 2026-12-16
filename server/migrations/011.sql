CREATE TABLE zod_chats(
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  conversation_id TEXT NOT NULL REFERENCES conversations(id)
);
ALTER TABLE messages ADD COLUMN feature TEXT;
CREATE TABLE reminders(
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  due_at INTEGER,
  completed_at INTEGER,
  cancelled_at INTEGER
);
CREATE INDEX reminders_due ON reminders(user_id,due_at);
CREATE TABLE reminder_deliveries(
  reminder_id TEXT NOT NULL REFERENCES reminders(id),
  subscription_id TEXT NOT NULL REFERENCES push_subscriptions(id) ON DELETE CASCADE,
  sent_at INTEGER NOT NULL,
  PRIMARY KEY(reminder_id,subscription_id)
);
