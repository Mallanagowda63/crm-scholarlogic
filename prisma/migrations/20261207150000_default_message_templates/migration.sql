-- Starter message templates, so the Message button has something to choose from. Admins can edit or hide them under Communication.
INSERT INTO "MessageTemplate" ("id", "name", "channel", "subject", "body", "isActive", "createdAt", "updatedAt") VALUES
  ('tpl_first_contact', 'First contact', 'WHATSAPP', NULL, E'Hi {{name}}, thank you for your interest in {{course}} at ScholarLogic. When is a good time to talk?', true, NOW(), NOW()),
  ('tpl_demo_invite', 'Demo class invitation', 'WHATSAPP', NULL, E'Hi {{name}}, you''re invited to a free demo class for {{course}} at ScholarLogic. Reply to pick a time that suits you.', true, NOW(), NOW()),
  ('tpl_follow_up', 'Follow-up', 'WHATSAPP', NULL, E'Hi {{name}}, just following up on {{course}} at ScholarLogic. Do you have any questions? We''re happy to help.', true, NOW(), NOW()),
  ('tpl_fee_reminder', 'Fee reminder', 'WHATSAPP', NULL, E'Hi {{name}}, your {{course}} fee instalment is due on {{due_date}}. Please contact us if you have any questions.', true, NOW(), NOW()),
  ('tpl_welcome_email', 'Welcome email', 'EMAIL', 'Welcome to ScholarLogic', E'Dear {{name}},\n\nWelcome to {{course}} at ScholarLogic. We''re glad to have you with us.\n\nRegards,\nScholarLogic', true, NOW(), NOW()),
  ('tpl_admission_email', 'Admission confirmed', 'EMAIL', 'Your admission is confirmed', E'Dear {{name}},\n\nYour admission to {{course}} at ScholarLogic is confirmed. Your first instalment is due on {{due_date}}.\n\nRegards,\nScholarLogic', true, NOW(), NOW())
ON CONFLICT ("name") DO NOTHING;
