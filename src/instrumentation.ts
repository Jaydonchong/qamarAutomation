export async function register() {
	if (process.env.NEXT_RUNTIME === 'nodejs') {
		const { startBackgroundWorkers } = await import('./server/content-review/screening-queue');
		await startBackgroundWorkers();
	}
}
