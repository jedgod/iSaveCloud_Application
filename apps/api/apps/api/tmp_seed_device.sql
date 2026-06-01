INSERT INTO devices (id, "userId", name, type, model, status, "storageUsedGb", "storageTotalGb")
VALUES ('device-smoke-1', 'local-user', 'Smoke Device', 'PHONE', 'Pixel 8', 'ONLINE', 48, 256)
ON CONFLICT (id) DO NOTHING;
