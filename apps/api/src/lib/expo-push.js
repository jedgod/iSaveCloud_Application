const EXPO_PUSH_ENDPOINT = 'https://exp.host/--/api/v2/push/send';

// Minimal Expo push sender using a raw HTTP call instead of the
// expo-server-sdk package, to avoid pulling in a dependency this codebase
// doesn't otherwise need. Delivery failures are swallowed: a push MFA
// challenge still exists and can be approved through polling even if the
// notification itself never arrives (e.g. no EAS project configured yet).
async function sendExpoPush(messages) {
  const list = Array.isArray(messages) ? messages : [messages];
  if (list.length === 0) return { data: [] };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetch(EXPO_PUSH_ENDPOINT, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(list),
      signal: controller.signal,
    });

    return await response.json().catch(() => ({ data: [] }));
  } catch {
    return { data: [] };
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = { sendExpoPush };
