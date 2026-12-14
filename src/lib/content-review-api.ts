import type {
	Channel,
	FindingSeverity,
	Region,
	ReviewTeam,
	SubmissionStatus,
	UserRole,
} from '@/server/content-review/model';

export type UserProfile = {
	id: string;
	username: string;
	role: UserRole;
	region: Region;
};

export type SubmissionSummary = {
	id: string;
	title: string;
	description: string;
	channel: Channel;
	status: SubmissionStatus;
	createdAt: string;
	updatedAt: string;
	canReview: boolean;
};

export type SubmissionFinding = {
	id: string;
	ruleId: string;
	evidence: string;
	severity: FindingSeverity;
	assignedTeam: ReviewTeam;
	ruleSnapshot: { region: Region; rule: string; severity: FindingSeverity };
	completedAt: string | null;
	completedByUserId: string | null;
};

export type SubmissionDetail = Omit<SubmissionSummary, 'description' | 'canReview'> & {
	region: Region;
	createdByUserId: string;
	content: string;
	screenResult: {
		id: string;
		result: 'COMPLETED' | 'FAILED' | null;
		metadata: Record<string, unknown>;
		createdAt: string;
		updatedAt: string;
		findings: SubmissionFinding[];
	} | null;
	statusHistory: { id: string; timestamp: string; event: string; actor: string }[];
};

export class ApiError extends Error {
	constructor(
		message: string,
		readonly status: number,
		readonly code: string,
	) {
		super(message);
	}
}

type ApiRequestInit = Omit<RequestInit, 'headers'> & {
	headers?: HeadersInit;
	token?: string;
};

export async function apiRequest<T>(path: string, options: ApiRequestInit = {}): Promise<T> {
	const { token, headers: inputHeaders, ...init } = options;
	const headers = new Headers(inputHeaders);
	headers.set('Accept', 'application/json');
	if (init.body !== undefined && !headers.has('Content-Type')) {
		headers.set('Content-Type', 'application/json');
	}
	if (token) {
		headers.set('Authorization', `Bearer ${token}`);
	}

	const response = await fetch(path, { ...init, headers });
	const body: unknown = await response.json().catch(() => null);
	if (!response.ok) {
		const error =
			body && typeof body === 'object' && 'error' in body
				? (body as { error?: { code?: string; message?: string } }).error
				: undefined;
		throw new ApiError(
			error?.message ?? 'The request could not be completed.',
			response.status,
			error?.code ?? 'REQUEST_FAILED',
		);
	}
	return body as T;
}
