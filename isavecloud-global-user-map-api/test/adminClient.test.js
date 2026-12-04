import test from "node:test";
import assert from "node:assert/strict";
import { buildGeoDrilldown, buildMapHref, geoAdminPages } from "../src/adminClient.js";

test("map drilldowns preserve shared geography and period filters", () => {
  assert.equal(buildGeoDrilldown("users", { countryCode: "GH", regionCode: "WEST_AFRICA", from: "2026-10-01", to: "2026-10-22" }), "/admin/users?countryCode=GH&regionCode=WEST_AFRICA&from=2026-10-01&to=2026-10-22");
  assert.equal(geoAdminPages.security.api, "/api/v1/admin/security/geo-summary");
  assert.equal(buildMapHref({ regionCode: "WEST_AFRICA", from: "2026-10-01" }), "/admin/mapping?regionCode=WEST_AFRICA&from=2026-10-01");
  assert.throws(() => buildGeoDrilldown("unknown", {}));
});
