import { createAccessToken } from '@/server/content-review/authentication';
import { authenticateUser } from '@/server/content-review/database';
import { HttpError, jsonError, requestJson } from '@/server/content-review/http';

export async function POST(request: Request) {
	try {
		const body = await requestJson(request);
		if (!body || typeof body !== 'object' || Array.isArray(body)) {
			throw new HttpError(400, 'INVALID_BODY', 'Request body must be an object.');
		}
		const input = body as Record<string, unknown>;
		if (
			typeof input.username !== 'string' ||
			input.username.length < 1 ||
			input.username.length > 255 ||
			typeof input.password !== 'string' ||
			input.password.length < 1 ||
			input.password.length > 1024
		) {
			throw new HttpError(400, 'INVALID_CREDENTIALS', 'Username and password are required.');
		}

		const user = await authenticateUser(input.username, input.password);
		if (!user) {
			throw new HttpError(401, 'UNAUTHORIZED', 'Username or password is incorrect.');
		}

		const accessToken = await createAccessToken(user.id);
		return Response.json({ accessToken, tokenType: 'Bearer', user });
	} catch (error) {
		return jsonError(error);
	}
}
