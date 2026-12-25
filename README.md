# Coding Blocks Classroom

Coding Blocks Classroom is one application. React provides the public homepage, learner workspace, and administration screens. One Node.js/Express backend serves the frontend and the API, with PostgreSQL and Prisma for persistence.

| Folder | Purpose |
|---|---|
| [frontend](frontend/) | React screens, landing-page styles, and brand assets |
| [backend](backend/) | Standalone Express API, Prisma schema, migrations, and API tests |
| [deploy/identity-staging](deploy/identity-staging/) | Container build, private staging configuration, and release checks |
| [docs](docs/) | Phase records, API contracts, and release runbooks |

## Run locally

Use Node.js 24 and a local PostgreSQL database dedicated to development. Create a `classroom_dev` database, copy the example environment file, and set the local database credentials in it.

```sh
npm run setup
test -f backend/.env || cp backend/.env.example backend/.env
```

After setting `DATABASE_URL` in `backend/.env`, apply the schema to that development database and start Classroom.

```sh
npm --prefix backend run db:migrate
npm start
```

Open the [local application](http://127.0.0.1:18142/) when using the example port. The launcher builds both folders and Express serves the result from one origin. Configure `SMTP_URL` and `MAIL_FROM` if you want to test local signup by email.

For frontend development with Vite hot reload, run `npm run dev:api` and `npm run dev` from the repository root in separate terminals. Open [Vite on port 5173](http://127.0.0.1:5173/). Vite proxies API requests to the local Express process on port 18144, and that process accepts sign-in requests from `http://127.0.0.1:5173`. Opening a Classroom page at `localhost:5173` redirects to that address. Use `npm run build` to build both folders. Use `npm run preview` in place of `npm run dev` to check the built frontend with the same development API.

For local student sign-in, run `npm --prefix backend run seed:student` after the backend build and database migration. The command creates a synthetic student and sample course in local `classroom_dev` and prints the credentials. Sign in on the same local URL you opened. Staging accounts belong to a separate environment.

Run the API integration suite against a disposable PostgreSQL instance. The backend can also be installed, built, and run on its own. [Standalone backend setup](backend/README.md)

```sh
npm --prefix backend run test:postgres
```

Make the PostgreSQL client and server tools available on `PATH`. For browser checks, set `CHROMIUM_EXECUTABLE` to a Chrome or Chromium binary and `CLASSROOM_TEST_FRONTEND_DIR="$PWD/frontend"` when running the test command.

## Deployment and release

Build the staging image from the repository root:

```sh
docker build -f deploy/identity-staging/Dockerfile -t classroom-identity-staging:review .
```

Staging keeps environment files and private course files outside the image. Use the [staging setup and account runbook](docs/phase-1-identity.md) and the [Phase 7 release checklist](docs/phase-7/release-checklist.md) for release and recovery. The [follow-up notes](docs/phase-1-to-5-followups.md) track pending integrations and feature work.

The [database consolidation record](docs/database-consolidation/README.md) tracks the 181 legacy tables, the historical import, and the production handoff. One-time import tools live in [deploy/data-migration](deploy/data-migration/) and are run separately from the application.

The application checkout uses the folders listed above. The old application source and deployment bundles were removed from this workspace. Retain the source database exports for reconciliation and recovery.

The existing local PostgreSQL data and review backups on this Mac are stored outside the checkout under `~/Library/Application Support/Coding Blocks Classroom/local-data`. The application connects using `DATABASE_URL`.
