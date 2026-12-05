-- Password reset by email was removed; drop its table on existing databases.
DROP TABLE IF EXISTS password_reset_tokens;
