/**
 * Standalone location seeder using raw pg — no Prisma upsert quirks.
 * Seeds 5 demo devices + 5 location records for the Last Known Locations panel.
 */
const { Client } = require('pg');
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

const DB = process.env.DATABASE_URL || 'postgresql://isavecloud:Etikese1986@localhost:5432/isavecloud';

const USER_ID = 'local-user';

const DEVICES = [
  { id: 'demo-device-1', name: 'iPhone 14 Pro Max',    type: 'PHONE',  status: 'ONLINE',  model: 'A2894',     platform: 'iOS 17.4.1',    serialNumber: 'SN-IPHONE-14PM-001',   imei: '358604012345678', storageUsedGb: 73,  storageTotalGb: 256 },
  { id: 'demo-device-2', name: 'MacBook Pro 16',        type: 'LAPTOP', status: 'OFFLINE', model: 'M2 Pro',    platform: 'macOS 14.3',    serialNumber: 'SN-MBP16-M2P-002',    imei: null,              storageUsedGb: 420, storageTotalGb: 512 },
  { id: 'demo-device-3', name: 'iPad Air 5',            type: 'TABLET', status: 'LOCKED',  model: '5th Gen',   platform: 'iPadOS 17.4',   serialNumber: 'SN-IPAD-AIR5-003',    imei: '353049998877661', storageUsedGb: 88,  storageTotalGb: 128 },
  { id: 'demo-device-4', name: 'Apple Watch Ultra 2',   type: 'OTHER',  status: 'ONLINE',  model: 'Ultra 2',   platform: 'watchOS 10.3',  serialNumber: 'SN-WATCH-ULTRA2-004', imei: null,              storageUsedGb: 4,   storageTotalGb: 32  },
  { id: 'demo-device-5', name: 'iPhone 12',             type: 'PHONE',  status: 'OFFLINE', model: 'A2172',     platform: 'iOS 16.7.5',    serialNumber: 'SN-IPHONE-12-005',    imei: '350457991234560', storageUsedGb: 45,  storageTotalGb: 64  },
];

const LOCATIONS = [
  { id: 'demo-loc-001', deviceId: 'demo-device-1', lat: 37.7749,  lng: -122.4194, address: '123 Main St, San Francisco, CA',      city: 'San Francisco', region: 'CA', country: 'USA', battery: 83, networkType: 'LTE',  markerColor: 'green',  source: 'DEVICE_AGENT', recordedAt: new Date(Date.now() - 2   * 60 * 1000) },
  { id: 'demo-loc-002', deviceId: 'demo-device-2', lat: 37.7890,  lng: -122.4010, address: '456 Market St, San Francisco, CA',    city: 'San Francisco', region: 'CA', country: 'USA', battery: 62, networkType: 'WIFI', markerColor: 'blue',   source: 'DEVICE_AGENT', recordedAt: new Date(Date.now() - 12  * 60 * 60 * 1000) },
  { id: 'demo-loc-003', deviceId: 'demo-device-3', lat: 37.7835,  lng: -122.4090, address: '789 3rd St, San Francisco, CA',       city: 'San Francisco', region: 'CA', country: 'USA', battery: 41, networkType: 'LTE',  markerColor: 'orange', source: 'DEVICE_AGENT', recordedAt: new Date(Date.now() - 15  * 60 * 1000) },
  { id: 'demo-loc-004', deviceId: 'demo-device-4', lat: 37.8044,  lng: -122.2711, address: '1 City Center, Oakland, CA',          city: 'Oakland',       region: 'CA', country: 'USA', battery: 78, networkType: 'LTE',  markerColor: 'purple', source: 'DEVICE_AGENT', recordedAt: new Date(Date.now() - 24  * 60 * 60 * 1000) },
  { id: 'demo-loc-005', deviceId: 'demo-device-5', lat: 34.0522,  lng: -118.2437, address: '500 S Grand Ave, Los Angeles, CA',    city: 'Los Angeles',   region: 'CA', country: 'USA', battery: 12, networkType: 'LTE',  markerColor: 'red',    source: 'DEVICE_AGENT', recordedAt: new Date(Date.now() - 3   * 24 * 60 * 60 * 1000) },
];

async function main() {
  const client = new Client({ connectionString: DB });
  await client.connect();

  try {
    // 1. Ensure user exists
    // Use DO NOTHING to avoid triggering the set_updated_at trigger on users
    // (users table has no updatedAt column but has that trigger)
    await client.query(`
      INSERT INTO users (id, email, name, "createdAt")
      VALUES ($1, $2, $3, NOW())
      ON CONFLICT (id) DO NOTHING
    `, [USER_ID, 'local-user@isavecloud.dev', 'Local Demo User']);
    console.log('✓ User ensured');

    // 2. Upsert devices
    for (const d of DEVICES) {
      await client.query(`
        INSERT INTO devices (
          id, "userId", name, type, status, model, platform,
          "serialNumber", imei, "storageUsedGb", "storageTotalGb",
          "monitoringEnabled", "remoteLockEnabled",
          "wipeProtectionEnabled", "factoryResetProtectionEnabled",
          "createdAt", "updatedAt"
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,true,true,true,true,NOW(),NOW())
        ON CONFLICT (id) DO UPDATE SET
          name=EXCLUDED.name, type=EXCLUDED.type, status=EXCLUDED.status,
          model=EXCLUDED.model, platform=EXCLUDED.platform,
          "updatedAt"=NOW()
      `, [d.id, USER_ID, d.name, d.type, d.status, d.model, d.platform,
          d.serialNumber, d.imei, d.storageUsedGb, d.storageTotalGb]);
      console.log(`✓ Device: ${d.name}`);
    }

    // 3. Upsert location records
    for (const loc of LOCATIONS) {
      await client.query(`
        INSERT INTO device_locations (
          id, "userId", "deviceId", lat, lng, address, city, region, country,
          battery, "networkType", "markerColor", source, "recordedAt"
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
        ON CONFLICT (id) DO UPDATE SET
          lat=EXCLUDED.lat, lng=EXCLUDED.lng, address=EXCLUDED.address,
          city=EXCLUDED.city, region=EXCLUDED.region, country=EXCLUDED.country,
          battery=EXCLUDED.battery, "networkType"=EXCLUDED."networkType",
          "markerColor"=EXCLUDED."markerColor", "recordedAt"=EXCLUDED."recordedAt"
      `, [loc.id, USER_ID, loc.deviceId, loc.lat, loc.lng, loc.address,
          loc.city, loc.region, loc.country, loc.battery, loc.networkType,
          loc.markerColor, loc.source, loc.recordedAt]);
      console.log(`✓ Location: ${loc.deviceId} → ${loc.address}`);
    }

    // 4. Verify
    const result = await client.query(
      `SELECT d.name, dl.address, dl."markerColor", dl."recordedAt"
       FROM devices d
       LEFT JOIN LATERAL (
         SELECT address, "markerColor", "recordedAt"
         FROM device_locations
         WHERE "deviceId" = d.id AND "userId" = $1
         ORDER BY "recordedAt" DESC LIMIT 1
       ) dl ON true
       WHERE d."userId" = $1
       ORDER BY d.name`,
      [USER_ID]
    );
    console.log('\nVerification:');
    for (const row of result.rows) {
      console.log(`  ${row.name.padEnd(25)} → ${row.address ?? 'No location'}`);
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error('Seed failed:', err.message);
  process.exit(1);
});
