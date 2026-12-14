export const userRoles = ['SUBMITTER', 'SHARIAH', 'COMPLIANCE'] as const;
export type UserRole = (typeof userRoles)[number];

export const regions = ['UAE', 'UK'] as const;
export type Region = (typeof regions)[number];

export const channels = ['INSTAGRAM_CAPTION', 'EMAIL', 'BLOG_EXCERPT', 'LANDING_PAGE'] as const;
export type Channel = (typeof channels)[number];

export const submissionStatuses = [
	'PENDING',
	'SCREENING',
	'SCREEN_COMPLETE',
	'IN_REVIEW',
	'ESCALATED',
	'CHANGES_REQUESTED',
	'FAILED',
	'PASSED',
	'REJECTED',
] as const;
export type SubmissionStatus = (typeof submissionStatuses)[number];

export const findingSeverities = ['ABSOLUTE', 'ESCALATE', 'FIX'] as const;
export type FindingSeverity = (typeof findingSeverities)[number];
export type ReviewTeam = 'SHARIAH' | 'COMPLIANCE';
export type ScreenResultStatus = 'COMPLETED' | 'FAILED';

export interface User {
	id: string;
	username: string;
	passwordHash: string;
	role: UserRole;
	region: Region;
}

export interface Finding {
	id: string;
	screenResultId: string;
	ruleId: string;
	evidence: string;
	severity: FindingSeverity;
	assignedTeam: ReviewTeam;
	ruleSnapshot: {
		region: Region;
		rule: string;
		severity: FindingSeverity;
	};
	completedAt: string | null;
	completedByUserId: string | null;
}

export interface ScreenResult {
	id: string;
	submissionId: string;
	result: ScreenResultStatus | null;
	findings: Finding[];
	metadata: Record<string, unknown> & {
		automation: string;
		automationRunId: string;
	};
	createdAt: string;
	updatedAt: string;
}

export interface Submission {
	id: string;
	region: Region;
	createdByUserId: string;
	title: string;
	channel: Channel;
	content: string;
	status: SubmissionStatus;
	screenResult: ScreenResult | null;
	createdAt: string;
	updatedAt: string;
}

export interface StatusEvent {
	id: string;
	submissionId: string;
	fromStatus: SubmissionStatus | null;
	toStatus: SubmissionStatus;
	changedByUserId: string | null;
	createdAt: string;
}
