# Workspace permission matrix

Workspace roles and permissions are resolved from the authenticated user's active
membership on every request. A platform support email is not a workspace role and
never bypasses membership or role checks.

| Operation | Staff | Owner |
| --- | --- | --- |
| List/select accessible workspaces | Yes | Yes |
| Create a workspace with an atomic Owner membership | Yes, with a valid active membership | Yes |
| Rename the selected workspace | No | Yes |
| Use jobs, customers, materials, suppliers and estimates | Yes | Yes |
| Create/change operational records | Yes | Yes |
| Read billing/business/equipment settings needed by the app | Yes | Yes |
| Change billing/business/equipment settings | No | Yes |
| Read financial audit history | No | Yes |
| Import, seed, export, restore and storage recovery operations | No | Yes |
| Bambu/integration writes and simulation | No | Yes |
| List, invite, approve, change or remove workspace members | No | Yes |

The backend permission map is defined in `backend/src/permissions.ts`. Routes must
use `requirePermission` for privileged operations; a frontend visibility check is
only a user-experience aid and is never authorization.
