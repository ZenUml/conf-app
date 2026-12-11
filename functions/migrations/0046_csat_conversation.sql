CREATE TABLE CsatConversation (
  id INTEGER PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  cloudId TEXT NOT NULL,
  accountId TEXT NOT NULL,
  product TEXT NOT NULL,
  score INTEGER NOT NULL CHECK (score BETWEEN 1 AND 5),
  email TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'replied', 'resolved')),
  replyId INTEGER,
  showCount INTEGER NOT NULL DEFAULT 0 CHECK (showCount BETWEEN 0 AND 3),
  createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE CsatMessage (
  id INTEGER PRIMARY KEY,
  conversationId INTEGER NOT NULL REFERENCES CsatConversation(id),
  submissionId TEXT NOT NULL,
  author TEXT NOT NULL CHECK (author IN ('user', 'team')),
  body TEXT NOT NULL,
  createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (conversationId, submissionId)
);

CREATE INDEX csat_conversation_inbox ON CsatConversation(cloudId, accountId, status, updatedAt);
CREATE INDEX csat_conversation_open ON CsatConversation(updatedAt) WHERE status = 'open';
CREATE INDEX csat_message_order ON CsatMessage(conversationId, id);

-- Every inserted message changes the conversation in the same transaction.
CREATE TRIGGER csat_message_update_conversation AFTER INSERT ON CsatMessage
BEGIN
  UPDATE CsatConversation
  SET status = CASE NEW.author WHEN 'team' THEN 'replied' ELSE 'open' END,
      replyId = CASE NEW.author WHEN 'team' THEN NEW.id ELSE replyId END,
      showCount = 0,
      updatedAt = NEW.createdAt
  WHERE id = NEW.conversationId;
END;
