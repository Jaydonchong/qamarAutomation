export class HttpError extends Error {
	constructor(
		readonly status: number,
		readonly code: string,
		message: string,
	) {
		super(message);
	}
}

export function jsonError(error: unknown): Response {
	if (error instanceof HttpError) {
		return Response.json(
			{ error: { code: error.code, message: error.message } },
			{ status: error.status },
		);
	}
	console.error('Unhandled API error', error);
	return Response.json(
		{ error: { code: 'SERVER_ERROR', message: 'An unexpected error occurred.' } },
		{ status: 500 },
	);
}

export async function requestJson(request: Request): Promise<unknown> {
	try {
		return await request.json();
	} catch {
		throw new HttpError(400, 'INVALID_JSON', 'Request body must be valid JSON.');
	}
}

export function requireUuid(value: string): string {
	if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
		throw new HttpError(400, 'INVALID_ID', 'Submission ID must be a UUID.');
	}
	return value;
}
