# iSaveCloud v8.3 Schema Fingerprint Contract

This JSON Schema is a proposed validation contract, not a dump of the live production database and not necessarily the exact output format of the existing `schema-fingerprint.js`. Adapt the extractor or transform its output before validation; do not assume direct compatibility.

`prod-schema.template.json` is synthetic and must not be used as production evidence.

Never include database URLs, credentials, user rows, raw sensitive defaults, or function/view bodies that contain secrets. Preserve structural fields; mark unknown defaults explicitly. Schema metadata itself may be sensitive and should be reviewed before sharing.

Example validation: `python -m jsonschema -i prod-schema.template.json prod-schema.schema.json` (requires the jsonschema package).

Do not run production migrations based on this schema alone.
