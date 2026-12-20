-- Create isolated integration/e2e test database alongside default tenderly DB
CREATE DATABASE tenderly_test;

-- Ensure UUID generation extension is available if needed on either DB
\connect tenderly
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

\connect tenderly_test
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
