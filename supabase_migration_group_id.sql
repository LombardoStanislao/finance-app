-- Migration: Add group_id to transactions for atomic parent-child linking
-- Run this SQL script in your Supabase SQL Editor

-- 1. Add group_id column to transactions
ALTER TABLE transactions
ADD COLUMN IF NOT EXISTS group_id UUID;

-- 2. Index for fast atomic group lookups and deletions
CREATE INDEX IF NOT EXISTS idx_transactions_group_id ON transactions(group_id);

COMMENT ON COLUMN transactions.group_id IS 'Shared UUID linking a main transaction with its automatic child transfers (VAT tax splits, bucket auto-distributions, or giroconto pairs).';
