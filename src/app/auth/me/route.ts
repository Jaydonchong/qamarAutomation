import { userIdFromRequest } from '@/server/content-review/auth';
import { withUserTransaction } from '@/server/content-review/database';
import { jsonError } from '@/server/content-review/http';

export async function GET(request: Request) {
	try {
		const userId = await userIdFromRequest(request);
		const user = await withUserTransaction(userId, async (_client, authenticatedUser) => ({
			id: authenticatedUser.id,
			username: authenticatedUser.username,
			role: authenticatedUser.role,
			region: authenticatedUser.region,
		}));
		return Response.json({ user });
	} catch (error) {
		return jsonError(error);
	}
}
