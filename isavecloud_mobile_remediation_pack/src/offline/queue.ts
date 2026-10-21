import * as Crypto from 'expo-crypto';import {getDb} from '@/database/localDb';
export async function enqueueJob(kind:'location-upload'|'backup-chunk'|'audit-event',payload:unknown){const db=await getDb(),id=Crypto.randomUUID(),now=new Date().toISOString();await db.runAsync(`INSERT INTO offline_jobs VALUES(?,?,?,'queued',0,?,?,?)`,id,kind,JSON.stringify(payload),now,now,now);return id}
