# Classroom API

The Express API uses Node.js 24 and a dedicated Classroom PostgreSQL database. This folder contains the npm dependency lockfile, TypeScript source, Prisma schema and migrations, and API tests. It can be installed and run on its own.

```sh
npm ci
test -f .env || cp .env.example .env
```

Set `DATABASE_URL` for a new or existing Classroom database. For deployment, set `MIGRATION_DATABASE_URL` to the separate migration connection as well. Then run the following commands from this folder.

```sh
npm run db:migrate
npm run build
npm start
```

With the example environment, `http://127.0.0.1:18142/health/ready` checks the database and `http://127.0.0.1:18142/api/v1/auth/options` reports the available sign-in methods. For API-only use, omit `CLASSROOM_SITE_DIR`. To serve the web app on the same origin, set it to an absolute path to the built frontend.

PostgreSQL is the required external service. Set the OneAuth OAuth credentials for Coding Blocks sign-in, `STAFF_MFA_KEY` for staff access, and `VDOCIPHER_API_SECRET` for protected video. `.env.example` lists the supported settings. Classroom uses its own database for account links, enrollments and application data.

For a local student account with a sample lesson, run `npm run seed:student` after building and migrating. The command prints the email and password for a new synthetic student in your loopback `classroom_dev` database.

Run `npm run test:postgres` with PostgreSQL client and server tools on `PATH`. This builds the API, migrates a disposable database and runs the integration tests. To include the browser checks, set `CLASSROOM_TEST_FRONTEND_DIR` to the React project folder and `CHROMIUM_EXECUTABLE` to a Chrome or Chromium binary.
