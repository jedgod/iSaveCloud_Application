# Apple supervised MDM

A profile template alone is not an MDM service. Production requires supervised device
enrollment (normally ADE), a real MDM server, valid APNs MDM certificate, signed command
queue, profile installation verification, enrollment-removal detection, and an
EraseDevice command only after PATPS authorization. Query device check-in after command
delivery before reporting completion. `allowEraseContentAndSettings=false` restricts
the Settings erase path on supported supervised devices; it does not guarantee all
erase/recovery paths are blocked.
