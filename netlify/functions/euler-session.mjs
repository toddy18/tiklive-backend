const apiBase = 'https://api.eulerstream.com';

export const config = {
    path: '/api/euler-session',
    rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ['ip', 'domain'] }
};

function reply(data, status = 200, headers = {}) {
    return Response.json(data, { status, headers: { ...headers, 'Cache-Control': 'no-store' } });
}

export default async function createSession(request) {
    if (request.method !== 'POST') {
        return reply({ message: 'Método no permitido.' }, 405, { Allow: 'POST' });
    }
    if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
        return reply({ message: 'Formato de solicitud no válido.' }, 415);
    }

    const input = await request.json().catch(() => null);
    const username = typeof input?.username === 'string'
        ? input.username.trim().replace(/^@/, '').toLowerCase()
        : '';
    if (!/^[a-z0-9_.]{1,24}$/.test(username) || username.endsWith('.')) {
        return reply({ message: 'Ingresa un nombre de usuario válido de TikTok.' }, 400);
    }

    const apiKey = Netlify.env.get('EULER_API_KEY')?.trim();
    if (!apiKey) {
        return reply({ message: 'Euler Stream aún no está configurado.' }, 503);
    }

    try {
        const options = {
            headers: { 'X-API-Key': apiKey, 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(10_000),
            redirect: 'error'
        };
        const accountResponse = await fetch(`${apiBase}/accounts/me`, options);
        if (!accountResponse.ok) return eulerError(accountResponse.status);
        const { account } = await accountResponse.json();
        if (!Number.isSafeInteger(account?.id) || account.id < 1) return eulerError();

        const tokenResponse = await fetch(`${apiBase}/accounts/${account.id}/jwt/create`, {
            ...options,
            method: 'POST',
            body: JSON.stringify({
                metadata: { version: 'v2', expireAfter: 60 },
                api: { enabled: false },
                websockets: { enabled: true, config: { allowedCreators: [username], maxWebSockets: 1 } }
            })
        });
        if (!tokenResponse.ok) return eulerError(tokenResponse.status);
        const { token } = await tokenResponse.json();
        if (typeof token !== 'string' || !token) return eulerError();
        return reply({ token, username });
    } catch {
        return eulerError();
    }
}

function eulerError(status) {
    if (status === 429) return reply({ message: 'Euler Stream alcanzó su límite. Intenta en unos minutos.' }, 429);
    if (status === 401 || status === 403) {
        return reply({ message: 'Euler Stream rechazó el acceso. Revisa los permisos de la integración.' }, 502);
    }
    return reply({ message: 'No se pudo conectar con Euler Stream. Intenta de nuevo.' }, 502);
}
