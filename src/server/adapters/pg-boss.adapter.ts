import 'server-only';

import { PgBoss } from 'pg-boss';
import { env } from '@/server/config/environment';

export type QueueJob<TData extends object> = {
	id: string;
	data: TData;
};

export type QueueHandler<TData extends object> = (jobs: QueueJob<TData>[]) => Promise<void>;

class PgBossAdapter {
	private readonly client: PgBoss;

	constructor(connectionString: string) {
		this.client = new PgBoss(connectionString);
		this.client.on('error', (error) => console.error('pg-boss error', error));
	}

	async start(): Promise<void> {
		await this.client.start();
	}

	async stop(): Promise<void> {
		await this.client.stop();
	}

	async createQueue(name: string): Promise<void> {
		await this.client.createQueue(name);
	}

	async send<TData extends object>(name: string, data: TData): Promise<string | null> {
		return this.client.send(name, data);
	}

	work<TData extends object>(name: string, handler: QueueHandler<TData>): Promise<string> {
		return this.client.work<TData>(name, (jobs) =>
			handler(jobs.map(({ id, data }) => ({ id, data }))),
		);
	}
}

export const jobQueue = new PgBossAdapter(env.databaseUrl);
