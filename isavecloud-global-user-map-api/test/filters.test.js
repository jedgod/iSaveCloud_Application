import test from "node:test";
import assert from "node:assert/strict";
import { parseMapFilters, scopeWhere } from "../src/filters.js";

test("map filters normalize ISO country codes and apply stable date defaults", () => {
  const filters = parseMapFilters({ countryCode: "us", regionCode: "north_america" }, new Date("2026-10-22T12:00:00Z"));
  assert.equal(filters.countryCode, "US");
  assert.equal(filters.regionCode, "NORTH_AMERICA");
  assert.equal(filters.from, "2026-09-23");
  assert.equal(filters.to, "2026-10-22");
});

test("invalid region, plan, metric, and date range are rejected", () => {
  assert.throws(() => parseMapFilters({ regionCode: "NARNIA" }));
  assert.throws(() => parseMapFilters({ planCode: "free'; DROP TABLE users;--" }));
  assert.throws(() => parseMapFilters({ metric: "raw_user_rows" }));
  assert.throws(() => parseMapFilters({ from: "2026-12-01", to: "2026-01-01" }));
  assert.throws(() => parseMapFilters({ from: "2026-02-31", to: "2026-03-01" }));
});

test("scope SQL uses bound parameters and never injects filter values", () => {
  const result = scopeWhere({ countryCode: "US", regionCode: "NORTH_AMERICA", accountStatus: "active", planCode: "pro" });
  assert.equal(result.values.length, 4);
  assert.equal(result.sql.includes("US"), false);
  assert.match(result.sql, /country_code = \$1/);
});
