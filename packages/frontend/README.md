# RONL Municipality Portal (MijnOmgeving)

> Simple React frontend demonstrating the complete RONL Business API architecture

> For full frontend developer documentation — component API calls, theming, adding pages, and feature flags — see [Frontend Development](https://iou-architectuur.open-regels.nl/ronl-business-api/developer/frontend-development/) on the IOU Architecture docs site.

**Municipality Portal** → **Keycloak** → **Business API** → **Operaton**

---

## 🎯 What This Demonstrates

This frontend implements the complete RONL Business API architecture — see [Features overview](https://iou-architectuur.open-regels.nl/ronl-business-api/features/overview/) for a full description.

```
Resident (You in browser)
    ↓ Login
Municipality Frontend (This app)
    ↓ Keycloak JS Adapter
Keycloak IAM (DigiD simulation)
    ↓ JWT Token
Business API (Secure layer)
    ↓ Authenticated REST
Operaton BPMN Engine (DMN evaluation)
```

---

## ✨ Features

- ✅ **Keycloak Authentication** - Automatic login with test users
- ✅ **JWT Token Management** - Handled by Keycloak JS adapter
- ✅ **DMN Evaluation** - Zorgtoeslag (healthcare allowance) calculator
- ✅ **Municipality Context** - Shows user's municipality (Utrecht)
- ✅ **Assurance Level** - Displays DigiD LoA (hoog/basis/midden)
- ✅ **API Health Check** - Real-time status of all services
- ✅ **Results Visualization** - Pretty display of DMN results

---

## 🚀 Quick Start

### Prerequisites

Make sure these are running:

- ✅ Keycloak: http://localhost:8080
- ✅ Business API: http://localhost:3002
- ✅ Operaton: http://localhost:8081

### 1. Install Dependencies

```bash
cd ronl-municipality-portal
npm install
```

### 2. Start Development Server

```bash
npm run dev
```

### 3. Open Browser

```
http://localhost:5173
```

You'll be automatically redirected to Keycloak login.

### 4. Login

Use one of the test users:

**Citizen (Utrecht)**

- Username: `test-citizen-utrecht`
- Password: `test123`

**Caseworker (Utrecht)**

- Username: `test-caseworker-utrecht`
- Password: `test123`

### 5. Test DMN Evaluation

The form is pre-filled with example data:

- Check/uncheck requirements
- Adjust income value
- Click "Berekenen" (Calculate)
- See the zorgtoeslag result!

---

## 🏗️ Project Structure

```
ronl-municipality-portal/
├── src/
│   ├── App.tsx                 # Main application component
│   ├── main.tsx                # React entry point
│   ├── index.css               # Tailwind CSS
│   └── services/
│       ├── keycloak.ts         # Keycloak authentication
│       └── api.ts              # Business API client
├── index.html                  # HTML template
├── vite.config.ts              # Vite configuration
├── tailwind.config.js          # Tailwind CSS config
├── package.json                # Dependencies
└── README.md                   # This file
```

---

## 🎨 Technologies Used

- **React 18** - UI framework
- **TypeScript** - Type safety
- **Vite** - Fast build tool
- **Tailwind CSS** - Utility-first styling
- **Keycloak JS** - Authentication adapter
- **Axios** - HTTP client

---

## 🔐 Authentication Flow

1. **App loads** → Keycloak JS adapter initializes
2. **Not logged in?** → Redirect to Keycloak login page
3. **User logs in** → Keycloak validates credentials
4. **Success** → Redirected back with JWT token
5. **Token stored** → Used for all API calls

---

## 🎨 Customize Styling

Edit `tailwind.config.js` or `src/index.css`.

---

## 📊 Architecture Benefits

This setup demonstrates:

✅ **Separation of Concerns**

- Frontend doesn't call Operaton directly
- All security handled by Business API
- Token validation centralized

✅ **Multi-Tenancy**

- Municipality from JWT token
- Automatic tenant isolation
- Each municipality has separate data

✅ **Audit Trail**

- All API calls logged
- User actions tracked
- Compliance with government requirements

✅ **Security**

- No credentials in frontend
- Short-lived JWT tokens (15 min)
- Automatic token refresh
- CORS properly configured

---

## 🚀 Production Deployment

### Build

```bash
npm run build
# Creates dist/ folder
```

### Deploy to Azure Static Web Apps

```bash
# Install Azure CLI
az login

# Create static web app
az staticwebapp create \
  --name ronl-portal \
  --resource-group ronl-production \
  --source ./dist \
  --location westeurope
```

The Static Web App needs no app settings for the frontend: its addresses are
built into `dist/config.js` per tier (see below).

### Production Configuration

The frontend does not have its backend, Keycloak or Linked Data Explorer
address built into its JavaScript (#552). It reads them at start-up from
`config.js`, which `index.html` loads before the app and which sets
`window.__RBA_CONFIG__`. One build can therefore serve any environment.

| Setting            | Container variable   | Build and dev (`.env.<mode>`) | Default             |
| ------------------ | -------------------- | ----------------------------- | ------------------- |
| `apiUrl`           | `API_URL`            | `VITE_API_URL`                | none: required      |
| `keycloakUrl`      | `KEYCLOAK_URL`       | `VITE_KEYCLOAK_URL`           | none: required      |
| `keycloakRealm`    | `KEYCLOAK_REALM`     | `VITE_KEYCLOAK_REALM`         | `ronl`              |
| `keycloakClientId` | `KEYCLOAK_CLIENT_ID` | `VITE_KEYCLOAK_CLIENT_ID`     | `ronl-business-api` |
| `ldeApiUrl`        | `LDE_API_URL`        | `VITE_LDE_API_URL`            | none: required      |
| `operatonUrl`      | `OPERATON_URL`       | `VITE_OPERATON_URL`           | none: required      |
| `crmUrl`           | `CRM_URL`            | `VITE_CRM_URL`                | no CRM              |

`apiUrl` and `ldeApiUrl` include `/v1`. `operatonUrl` is the address of the
engine's web apps, without `/engine-rest`: the Operaton Cockpit link on the
Gereedschap screen opens it, so it must be one a browser can reach. `crmUrl` is
the address of the CRM (linked-data-explorer's compose profile `crm`): when it is
set, Flevoland's landing page shows a CRM card that opens it. Unset, it takes the
default `https://crm.invalid`, which stands for no CRM, and there is no card.
Every address must be an absolute
http(s) URL without credentials, query or fragment.

- **Dev server:** `npm run dev` serves `/config.js` from `.env.development`.
- **Azure builds:** `build:acc` and `build:prod` write `dist/config.js` from
  `.env.acceptance` and `.env.production`. Before deploying, both workflows
  run `scripts/runtime-config.mjs --check-dist`: `config.js` must name that
  tier, and no tier hostname may appear in `dist/assets/`.
- **Container image** (#553): `build:image` uses `.env.image`, whose addresses
  are placeholders (`*.invalid`) and whose link-preview tags name no site. At
  start-up the container writes `config.js` from the container variables:
  `node scripts/runtime-config.mjs --write dist/config.js --app runtime-config.json`.

When a required setting is missing, the page shows one sentence naming it and
does not start sign-in. The settings, their order and their defaults live in
`runtime-config.json`; `src/config.ts` is the only module that reads them.
`scripts/runtime-config.mjs` is shared byte for byte with linked-data-explorer
and ttl-editor (owned by ttl-editor): change it there, never here.

---

## 📝 Testing Checklist

For automated tests (Vitest + React Testing Library conventions, tooling, and
the coverage backlog), see the testing docs:
https://iou-architectuur.open-regels.nl/ronl-business-api/developer/testing/overview/.
The checklist below is for manual QA passes.

- [ ] Can login with test-citizen-utrecht
- [ ] Can login with test-caseworker-utrecht
- [ ] API health shows all services UP
- [ ] Municipality displayed correctly (Utrecht)
- [ ] Assurance level shows "hoog"
- [ ] Can calculate zorgtoeslag
- [ ] Results display correctly
- [ ] Can logout and login again
- [ ] Token auto-refreshes after 15 minutes

---

## 🎓 Learning Resources

- **Keycloak JS:** https://www.keycloak.org/docs/latest/securing_apps/#_javascript_adapter
- **React:** https://react.dev
- **Vite:** https://vitejs.dev
- **Tailwind CSS:** https://tailwindcss.com

---

## 🤝 Integration with Business API

This frontend calls these Business API endpoints:

- `GET /v1/health` - Check API health
- `POST /v1/decision/:key/evaluate` - Evaluate DMN
- `POST /v1/process/:key/start` - Start BPMN process

All calls include:

- `Authorization: Bearer <token>` header
- Automatic token refresh
- Municipality context from token

---

## 💡 Tips

- **F12** - Open browser DevTools
- **Network tab** - See API requests/responses
- **Console tab** - See Keycloak token info
- **Logout** - Click "Uitloggen" in header
- **Test Different Users** - Logout and login as different user

---

## 🤝 Support & Resources

- **Full developer docs:** [Frontend Development](https://iou-architectuur.open-regels.nl/ronl-business-api/developer/frontend-development/)
- **API Documentation:** http://localhost:3002 (when running)
- **Keycloak Docs:** https://www.keycloak.org/docs/23.0/
- **React Docs:** https://react.dev
- **Express Docs:** https://expressjs.com

---

**🎉 Your complete RONL architecture is now running!**

All components working together:

- ✅ Frontend (Port 5173)
- ✅ Keycloak (Port 8080)
- ✅ Business API (Port 3002)
- ✅ Operaton (Port 8081)
