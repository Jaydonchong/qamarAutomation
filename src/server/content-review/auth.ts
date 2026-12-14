import 'server-only';

import { timingSafeEqual } from 'node:crypto';
import { jwtVerify } from 'jose';
import { env } from '@/server/config/environment';
import { HttpError } from './http';

const tokenKey = new TextEncoder().encode(env.accessTokenSecret);

export async function userIdFromRequest(request: Request): Promise<string> {
	const authorization = request.headers.get('authorization');
	const match = authorization?.match(/^Bearer ([^ ]+)$/);
	if (!match) {
		throw new HttpError(401, 'UNAUTHORIZED', 'A bearer access token is required.');
	}

	try {
		const { payload } = await jwtVerify(match[1], tokenKey, {
			algorithms: ['HS256'],
			requiredClaims: ['exp', 'sub'],
		});
		if (
			typeof payload.sub !== 'string' ||
			!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
				payload.sub,
			)
		) {
			throw new HttpError(401, 'UNAUTHORIZED', 'The access token subject is invalid.');
		}
		return payload.sub;
	} catch {
		throw new HttpError(401, 'UNAUTHORIZED', 'The access token is invalid or expired.');
	}
}

export function isAutomationRequest(request: Request): boolean {
	const authorization = request.headers.get('authorization');
	const match = authorization?.match(/^Bearer ([^ ]+)$/);
	if (!match) {
		return false;
	}
	const received = Buffer.from(match[1]);
	const expected = Buffer.from(env.automationApiToken);
	return received.length === expected.length && timingSafeEqual(received, expected);
}
