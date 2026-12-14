import 'server-only';
import '@/server/adapters/dotenv.adapter';

export class Environment {
	readonly databaseUrl: string;
	readonly accessTokenSecret: string;
	readonly automationApiToken: string;
	readonly screeningWebhookBaseUrl: string;

	constructor(variables: NodeJS.ProcessEnv) {
		const databaseUrl = variables.DATABASE_URL;

		if (!databaseUrl) {
			throw new Error(
				'DATABASE_URL is required. Copy .env.example to .env and set its values.',
			);
		}

		let parsedDatabaseUrl: URL;

		try {
			parsedDatabaseUrl = new URL(databaseUrl);
		} catch {
			throw new Error('DATABASE_URL must be a valid PostgreSQL connection URL.');
		}

		if (!['postgres:', 'postgresql:'].includes(parsedDatabaseUrl.protocol)) {
			throw new Error('DATABASE_URL must use the postgres or postgresql protocol.');
		}

		this.databaseUrl = databaseUrl;

		const accessTokenSecret = variables.ACCESS_TOKEN_SECRET;
		if (!accessTokenSecret || accessTokenSecret.length < 32) {
			throw new Error('ACCESS_TOKEN_SECRET must contain at least 32 characters.');
		}
		this.accessTokenSecret = accessTokenSecret;

		const automationApiToken = variables.AUTOMATION_API_TOKEN;
		if (!automationApiToken || automationApiToken.length < 32) {
			throw new Error('AUTOMATION_API_TOKEN must contain at least 32 characters.');
		}
		this.automationApiToken = automationApiToken;

		const screeningWebhookBaseUrl = variables.SCREENING_WEBHOOK_BASE_URL;
		if (!screeningWebhookBaseUrl) {
			throw new Error('SCREENING_WEBHOOK_BASE_URL is required.');
		}
		let parsedScreeningWebhookBaseUrl: URL;
		try {
			parsedScreeningWebhookBaseUrl = new URL(screeningWebhookBaseUrl);
		} catch {
			throw new Error('SCREENING_WEBHOOK_BASE_URL must be a valid HTTP URL.');
		}
		if (!['http:', 'https:'].includes(parsedScreeningWebhookBaseUrl.protocol)) {
			throw new Error('SCREENING_WEBHOOK_BASE_URL must use HTTP or HTTPS.');
		}
		this.screeningWebhookBaseUrl = screeningWebhookBaseUrl.replace(/\/$/, '');
	}
}

export const env = new Environment(process.env);
