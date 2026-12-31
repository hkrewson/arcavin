-- One live attempt per run. Replacing it cascades to the old receipts and rows.
ALTER TABLE metadata.sync_attempts
    ADD COLUMN attempt_number integer NOT NULL DEFAULT 1 CHECK (attempt_number BETWEEN 1 AND 3),
    ADD COLUMN last_progress_at timestamptz;
