# Qamar Content Review

Qamar Content Review is a prototype for checking marketing content for the fictional Qamar Invest app before publication.

Marketing submits a title, region, channel, and content. AI screening checks the submission against the case-study rulebook and reports each finding with its severity and responsible team. Shariah and Compliance reviewers handle assigned findings, record approval or rejection, and leave an audit trail of status changes.

Absolute issues are rejected automatically, and a failed screening is never treated as approval. The rulebook and example content are fictional and are not real Shariah or regulatory guidance.

## Getting started

Install the locked dependencies with `npm ci`.

Run the development server with `npm run dev` and open <http://localhost:3000>.

## API and data store

Copy `.env.example` to `.env` before starting PostgreSQL.
The database initialization scripts create a restricted `qamar_app` role and apply PostgreSQL row-level security policies when the Postgres data volume is first created.
Existing volumes do not rerun initialization scripts.
Start PostgreSQL with `docker compose up -d postgres` before running `npm run db:setup` for an existing volume.

User routes require an `Authorization: Bearer <JWT>` token signed with `ACCESS_TOKEN_SECRET` using HS256.
The token must include a UUID `sub` claim and an `exp` claim.
The API loads the user's role and region from the database; token role and region claims are ignored.
`POST /auth/login` issues the user token; user records must be provisioned in the database.
Internal workflow routes require `Authorization: Bearer <AUTOMATION_API_TOKEN>`.
Set `SCREENING_WEBHOOK_BASE_URL` to the active n8n production webhook prefix; the server appends `/submissions/:submissionId/screen` and sends no submission body.

| Method and path                                   | Request                                                          | Result                                                                                                     |
| ------------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `POST /auth/login`                                | `username`, `password`                                           | Verifies credentials and returns a bearer token.                                                           |
| `GET /auth/me`                                    | —                                                                | Returns the authenticated user's role and region.                                                          |
| `POST /submissions`                               | `region`, `title`, `channel`, `content`                          | Creates a `PENDING` submission for the authenticated submitter.                                            |
| `GET /submissions/:submissionId`                  | —                                                                | Returns the submission, latest screen result, findings, and status history when RLS permits access.        |
| `PATCH /submissions/:submissionId`                | Content fields or `reviewResult` set to `APPROVED` or `REJECTED` | Submitters edit drafts; assigned reviewers record a team outcome.                                          |
| `POST /submissions/:submissionId/findings`        | `result`, `findings`, `metadata`                                 | Saves the result and findings, sets `SCREEN_COMPLETE`, and queues asynchronous status processing.          |
| `POST /internal/submissions/:submissionId/status` | `status: "SCREENING"`                                            | Lets the trusted workflow mark a submission as screening.                                                  |
| `GET /submission/:submissionId`                   | —                                                                | Automation-only; returns `id`, `region`, `title`, `channel`, `content`, and `status` at the top level.     |
| `PATCH /submission/:submissionId`                 | `{ "status": "SCREENING" }`                                      | Automation-only; locks and transitions only `PENDING` submissions. Repeated `SCREENING` is idempotent.     |
| `POST /submission/:submissionId/review`           | `{ "results": [{ "ruleId", "evidence", "severity" }] }`          | Automation-only; validates each rule, derives team assignments, saves once, and queues outcome processing. |

`ScreenResult.result` is `COMPLETED` or `FAILED` and tracks screening execution.
Both pg-boss workers start with the Next.js Node server process.
The screening worker forwards queued submissions to the external workflow at `/webhook/submissions/:submissionId/screen`.
The workflow fetches the top-level submission, sets `SCREENING`, runs automated screening, and posts `{ "results": [...] }` to the review endpoint.
The n8n HTTP Request nodes must replace `YOUR_API_BASE_URL` with the deployed backend base URL and send `Authorization: Bearer <AUTOMATION_API_TOKEN>`.
The current inactive workflow has neither value configured and reports a production webhook prefix that includes its webhook ID; set `SCREENING_WEBHOOK_BASE_URL` to that full prefix after activation.
The review endpoint stores `x-n8n-execution-id` in result metadata when supplied; the current workflow does not send that header, so its run ID is recorded as `not-provided`.
The second worker processes findings after `SCREEN_COMPLETE` and derives the next submission status.
An absolute finding rejects the submission; an escalation routes it to review; a fix finding requests content changes; no findings require Compliance review.
Rule IDs are strings because the rulebook uses values such as `S1` and `F2`.

The API records reviewer completion time and user on findings.
The overall submission status records rejection or approval; individual finding approval or rejection is not stored.

The database applies RLS using transaction-local user, role, region, and automation context.
Backend handlers enforce the same access rules before writes.

## Project checks

- `npm run format:verify` checks formatting.
- `npm run lint:verify` runs ESLint.
- `npm run typecheck:verify` checks TypeScript.
- `npm test` runs the focused API adapter and screening lifecycle tests.
- `npm run build` creates the production build.
