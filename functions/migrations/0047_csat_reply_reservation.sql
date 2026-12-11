ALTER TABLE CsatConversation ADD COLUMN reservationId TEXT;
ALTER TABLE CsatConversation ADD COLUMN reservationExpiresAt TEXT;

DROP TRIGGER csat_message_update_conversation;
CREATE TRIGGER csat_message_update_conversation AFTER INSERT ON CsatMessage
BEGIN
  UPDATE CsatConversation
  SET status = CASE NEW.author WHEN 'team' THEN 'replied' ELSE 'open' END,
      replyId = CASE NEW.author WHEN 'team' THEN NEW.id ELSE replyId END,
      showCount = 0,
      reservationId = NULL,
      reservationExpiresAt = NULL,
      updatedAt = NEW.createdAt
  WHERE id = NEW.conversationId;
END;
