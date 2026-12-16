CREATE VIRTUAL TABLE conversation_search USING fts5(content, content='messages', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
INSERT INTO conversation_search(conversation_search) VALUES('rebuild');

CREATE TRIGGER messages_search_insert AFTER INSERT ON messages BEGIN
  INSERT INTO conversation_search(rowid,content) VALUES(new.id,new.content);
END;
CREATE TRIGGER messages_search_delete AFTER DELETE ON messages BEGIN
  INSERT INTO conversation_search(conversation_search,rowid,content) VALUES('delete',old.id,old.content);
END;
CREATE TRIGGER messages_search_update AFTER UPDATE OF content ON messages BEGIN
  INSERT INTO conversation_search(conversation_search,rowid,content) VALUES('delete',old.id,old.content);
  INSERT INTO conversation_search(rowid,content) VALUES(new.id,new.content);
END;
