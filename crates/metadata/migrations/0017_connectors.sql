ALTER TABLE metadata.sources ADD COLUMN connector text NOT NULL DEFAULT 'postgresql'
    CHECK (connector IN ('postgresql', 'mysql', 'sqlite'));
