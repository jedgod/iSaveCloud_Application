import * as SQLite from 'expo-sqlite';

let db: SQLite.SQLiteDatabase | null = null;

export async function getDb() {
	if (db) return db;
	db = await SQLite.openDatabaseAsync('isavecloud.db');
	await db.execAsync(`
		PRAGMA journal_mode=WAL;
		PRAGMA secure_delete=ON;
		CREATE TABLE IF NOT EXISTS offline_jobs(
			id TEXT PRIMARY KEY NOT NULL,
			kind TEXT NOT NULL,
			payload_json TEXT NOT NULL,
			owner_id TEXT,
			status TEXT NOT NULL,
			attempts INTEGER NOT NULL,
			next_attempt_at TEXT NOT NULL,
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL
		);
		CREATE TABLE IF NOT EXISTS backup_manifests(id TEXT PRIMARY KEY NOT NULL,state TEXT NOT NULL,manifest_json TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
	`);
	const columns = await db.getAllAsync<{name: string}>('PRAGMA table_info(offline_jobs)');
	if (!columns.some(column => column.name === 'owner_id')) {
		await db.execAsync('ALTER TABLE offline_jobs ADD COLUMN owner_id TEXT');
	}
	return db;
}
