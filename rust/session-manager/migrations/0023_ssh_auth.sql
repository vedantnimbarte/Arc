-- How a saved SSH host signs in: 'key' (its identity_id key file),
-- 'password' (kept in the OS credential vault, never here) or 'agent'
-- (the user's running SSH agent). Existing hosts keep using their key.

ALTER TABLE ssh_hosts ADD COLUMN auth TEXT NOT NULL DEFAULT 'key';
