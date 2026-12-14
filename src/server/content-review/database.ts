import 'server-only';

import { Pool, type PoolClient } from 'pg';
import { env } from '@/server/config/environment';
import { HttpError } from './http';
import type { User, UserRole, Region } from './model';

const pool = new Pool({ connectionString: env.databaseUrl });

export interface UserContext {
	id: string;
	username: string;
	role: UserRole;
	region: Region;
}

export type AuthenticatedUser = UserContext;

export async function authenticateUser(
	username: string,
	password: string,
): Promise<AuthenticatedUser | null> {
	const client = await pool.connect();
	try {
		await client.query('BEGIN');
		await client.query('SET LOCAL ROLE qamar_app');
		await client.query("SELECT set_config('app.auth_username', $1, true)", [username]);
		const { rows } = await client.query<AuthenticatedUser>(
			`SELECT id, username, role, region FROM users
			 WHERE username = $1 AND password_hash = extensions.crypt($2, password_hash)`,
			[username, password],
		);
		await client.query('COMMIT');
		return rows[0] ?? null;
	} catch (error) {
		await client.query('ROLLBACK');
		throw error;
	} finally {
		client.release();
	}
}

export async function withUserTransaction<T>(
	userId: string,
	callback: (client: PoolClient, user: UserContext) => Promise<T>,
): Promise<T> {
	const client = await pool.connect();
	try {
		await client.query('BEGIN');
		await client.query('SET LOCAL ROLE qamar_app');
		await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
		const { rows } = await client.query<User>(
			'SELECT id, username, password_hash AS "passwordHash", role, region FROM users WHERE id = $1',
			[userId],
		);
		const dbUser = rows[0];
		if (!dbUser) {
			throw new HttpError(401, 'UNAUTHORIZED', 'The authenticated user does not exist.');
		}
		const user = {
			id: dbUser.id,
			username: dbUser.username,
			role: dbUser.role,
			region: dbUser.region,
		};
		await client.query("SELECT set_config('app.user_role', $1, true)", [user.role]);
		await client.query("SELECT set_config('app.region', $1, true)", [user.region]);
		const result = await callback(client, user);
		await client.query('COMMIT');
		return result;
	} catch (error) {
		await client.query('ROLLBACK');
		throw error;
	} finally {
		client.release();
	}
}

export async function withAutomationTransaction<T>(
	submissionId: string,
	callback: (client: PoolClient, region: Region) => Promise<T>,
): Promise<T> {
	const client = await pool.connect();
	try {
		await client.query('BEGIN');
		await client.query('SET LOCAL ROLE qamar_app');
		await client.query("SELECT set_config('app.actor', 'AUTOMATION', true)");
		await client.query("SELECT set_config('app.submission_id', $1, true)", [submissionId]);
		const { rows } = await client.query<{ region: Region }>(
			'SELECT region FROM submissions WHERE id = $1',
			[submissionId],
		);
		const submission = rows[0];
		if (!submission) {
			throw new HttpError(404, 'NOT_FOUND', 'Submission not found.');
		}
		await client.query("SELECT set_config('app.region', $1, true)", [submission.region]);
		const result = await callback(client, submission.region);
		await client.query('COMMIT');
		return result;
	} catch (error) {
		await client.query('ROLLBACK');
		throw error;
	} finally {
		client.release();
	}
}

export async function transitionSubmission(
	client: PoolClient,
	submissionId: string,
	fromStatus: string | null,
	toStatus: string,
	changedByUserId: string | null,
	event = `Status changed to ${toStatus}`,
): Promise<void> {
	await client.query('UPDATE submissions SET status = $2, updated_at = now() WHERE id = $1', [
		submissionId,
		toStatus,
	]);
	await client.query(
		`INSERT INTO status_events (submission_id, from_status, to_status, changed_by_user_id, event)
		 VALUES ($1, $2, $3, $4, $5)`,
		[submissionId, fromStatus, toStatus, changedByUserId, event],
	);
}
