-- What a conversion job did to each page: a JSON list of
-- [pageId, outcome, versionBefore, versionAfter], in the order processed.
-- Ids, outcome names and version numbers only; never titles or content.
ALTER TABLE ConversionJob ADD COLUMN pageResults TEXT;
