-- Older admissions have no retry token and remain final.
ALTER TABLE LiteWelcomeClaim ADD COLUMN attemptId TEXT;
