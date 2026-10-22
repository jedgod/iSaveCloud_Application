# Operations menus

The shared header menus appear on the admin and staff dashboards and their module pages.

- Profile identity comes from the authenticated API session. Profile, security/MFA, personal sessions, activity, support, and sign-out each have a separate destination.
- Notifications combine recorded security signals, pending reviews, and active operational incidents. Missing feeds are shown as unavailable rather than healthy.
- Environment selection never changes a label while keeping the same production data. It navigates to a separately configured deployment only after confirmation. Authentication tokens are not included in the destination URL.

Configure these server environment variables, then restart the API:

```dotenv
OPERATIONS_ENVIRONMENT=production
OPERATIONS_PRODUCTION_URL=https://app.example.com
OPERATIONS_STAGING_URL=https://staging.example.com
OPERATIONS_SANDBOX_URL=https://sandbox.example.com
```

Replace the example destinations with actual deployments. Unconfigured destinations remain disabled. Production accepts HTTPS destinations without embedded credentials; local HTTP origins are supported only outside production.

Menu keyboard controls: Enter/Space opens, Up/Down moves, Home/End selects the first/last item, typing jumps to a matching item, Escape closes and restores focus. Outside clicks close the menu. Menus position above the trigger when there is insufficient room below.

Account changes, policy edits, session revocation, and review decisions remain in their operational workspaces. They require a confirmation step; the API independently enforces role restrictions, transaction boundaries, and audit logging.
