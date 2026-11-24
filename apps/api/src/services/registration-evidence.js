'use strict';
const fail = (status, code, message) => Object.assign(new Error(message), {status, code});
async function linkRegistrationEvidence(client, {userId, deviceId, code, uploadIds}) {
  if (!Array.isArray(uploadIds) || uploadIds.length < 3 || uploadIds.length > 10 || new Set(uploadIds).size !== uploadIds.length || uploadIds.some(id => typeof id !== 'string' || id.length > 128)) {
    throw fail(400, 'EVIDENCE_REQUIRED', 'Upload a profile photo and two different identity documents before registration.');
  }
  const result = await client.query(`SELECT id,"uploadKind","documentType","deviceId" FROM registration_uploads WHERE "userId"=$1 AND "deviceRegistrationCode"=$2 AND id=ANY($3::text[]) FOR UPDATE`, [userId, code, uploadIds]);
  const rows = result.rows;
  if (rows.length !== uploadIds.length || rows.some(row => row.deviceId && row.deviceId !== deviceId) || !rows.some(row => row.uploadKind === 'profile-photo') || new Set(rows.filter(row => row.uploadKind === 'id-document').map(row => row.documentType).filter(Boolean)).size < 2) {
    throw fail(409, 'EVIDENCE_INCOMPLETE', 'Required uploads are missing, belong to another registration, or have not finished uploading.');
  }
  await client.query(`UPDATE registration_uploads SET "deviceId"=$1 WHERE "userId"=$2 AND id=ANY($3::text[])`, [deviceId, userId, uploadIds]);
  return rows.length;
}
module.exports = {linkRegistrationEvidence};
