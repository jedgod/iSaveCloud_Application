# Apple managed-device requirements

Strong format protection requires supervision, MDM enrollment, Apple Business
Manager/Automated Device Enrollment where appropriate, a non-removable
enrollment, APNs MDM credentials, signed profiles, check-in handling, and a
durable command queue. A normal consumer iOS app cannot prevent all erase paths.
Do not report protection active until Apple acknowledges profile installation
and the server verifies the installed restriction state.
