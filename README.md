# Qamar Content Review

Qamar Content Review is a prototype for checking marketing content for the fictional Qamar Invest app before publication.

Marketing submits a title, region, channel, and content. AI screening checks the submission against the case-study rulebook and reports each finding with its severity, responsible team, and suggested fix. Shariah and Compliance reviewers handle assigned findings, record approval or rejection, and leave an audit trail of status changes.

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
This prototype does not issue user tokens or create users.
The findings route requires `AUTOMATION_API_TOKEN` and is intended for the screening workflow.

| Method and path                            | Request                                                          | Result                                                                                              |
| ------------------------------------------ | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `POST /submissions`                        | `region`, `title`, `channel`, `content`                          | Creates a `PENDING` submission for the authenticated submitter.                                     |
| `GET /submissions/:submissionId`           | —                                                                | Returns the submission, latest screen result, findings, and status history when RLS permits access. |
| `PATCH /submissions/:submissionId`         | Content fields or `reviewResult` set to `APPROVED` or `REJECTED` | Submitters edit drafts; assigned reviewers record a team outcome.                                   |
| `POST /submissions/:submissionId/findings` | `result`, `findings`, `metadata`                                 | Records a screening result and derives the submission status from the rulebook findings.            |

`ScreenResult.result` is `COMPLETED` or `FAILED` and tracks screening execution.
Submission statuses carry the workflow outcome.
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
- `npm run build` creates the production build.
