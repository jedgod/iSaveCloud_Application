# Country boundaries

`countries-110m.geojson` is derived from Natural Earth v5.1.2, Admin 0 Countries,
1:110 million scale. Natural Earth data is public domain.

Source: https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_110m_admin_0_countries.geojson

Source SHA-256: `6866c877d39cba9c357620878839b336d569f8c662d3cfab4cb1dbe2d39c977f`

177 features; coordinates rounded to four decimal places. Only `NAME_EN` (as
`name`) and `ISO_A2_EH` (as `code`, falling back to `ISO_A2`) are retained.
Features without a two-letter code have an empty code and remain neutral.
France and Norway use their ISO_A2_EH codes. Tiny countries may not have a
polygon at this scale; their account totals, bubbles and table rows remain.

Boundary depiction follows Natural Earth's dataset. It is a visualization of
aggregated registration countries, not device locations or a legal boundary service.
The asset is served locally; map display does not require third-party tile requests.
