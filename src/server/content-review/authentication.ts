import 'server-only';

import { SignJWT } from 'jose';
import { env } from '@/server/config/environment';

const tokenKey = new TextEncoder().encode(env.accessTokenSecret);

export function createAccessToken(userId: string): Promise<string> {
	return new SignJWT({})
		.setProtectedHeader({ alg: 'HS256' })
		.setSubject(userId)
		.setIssuedAt()
		.setExpirationTime('8h')
		.sign(tokenKey);
}
