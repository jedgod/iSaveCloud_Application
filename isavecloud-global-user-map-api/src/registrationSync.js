const INTERNAL_PATH = "/internal/v1/admin-map/users";

// Call from the existing account-created/profile-country-updated event handler.
// Pass only the verified country-level profile fields; never pass IP/location/email.
export async function syncUserGeo({ apiOrigin, secret, user }) {
  const response = await fetch(`${apiOrigin}${INTERNAL_PATH}/${encodeURIComponent(user.id)}`, {
    method: "PUT",
    headers: { "content-type": "application/json", "x-internal-geo-sync-secret": secret },
    body: JSON.stringify({
      countryCode: user.verifiedCountryCode,
      countryName: user.verifiedCountryName,
      regionCode: user.regionCode,
      countryVerified: Boolean(user.countryVerified),
      accountStatus: user.status,
      planCode: user.planCode,
      mfaEnabled: Boolean(user.mfaEnabled),
      createdAt: user.createdAt,
    }),
  });
  if (!response.ok) throw new Error(`Geo index sync failed: ${response.status}`);
}

export async function removeUserGeo({ apiOrigin, secret, userId }) {
  const response = await fetch(`${apiOrigin}${INTERNAL_PATH}/${encodeURIComponent(userId)}`, {
    method: "DELETE",
    headers: { "x-internal-geo-sync-secret": secret },
  });
  if (!response.ok) throw new Error(`Geo index removal failed: ${response.status}`);
}
