const express = require('express');
const http = require('node:http');
const path = require('node:path');
const { Server } = require('socket.io');
const { WebcastPushConnection } = require('tiktok-live-connector/legacy');

const app = express();
app.use(express.static(path.join(__dirname, 'public')));

const server = http.createServer(app);
const io = new Server(server, { transports: ['websocket'] });
const sessions = new Map();
const idleMs = 10_000;
const retryMs = 15_000;
const maxSessions = 8;

function publishStatus(session, status, message) {
    session.status = { status, message, username: session.username };
    for (const viewer of session.viewers) viewer.emit('status-update', session.status);
}

function closeSession(session, delay = 0) {
    if (session.closing) return;
    session.closing = true;
    clearTimeout(session.idleTimer);
    for (const viewer of session.viewers) viewer.data.session = null;
    session.viewers.clear();
    const disconnected = Promise.resolve().then(() => session.connection.disconnect()).catch(() => {});
    if (delay) {
        const retryWindow = new Promise(resolve => setTimeout(resolve, delay).unref());
        Promise.all([disconnected, retryWindow]).then(() => sessions.delete(session.username));
    } else {
        disconnected.then(() => sessions.delete(session.username));
    }
}

function leaveSession(socket) {
    const session = socket.data.session;
    if (!session) return;
    socket.data.session = null;
    session.viewers.delete(socket);
    if (session.viewers.size === 0) {
        session.idleTimer = setTimeout(() => closeSession(session), idleMs).unref();
    }
}

function createSession(username) {
    const connection = new WebcastPushConnection(username, {
        apiKey: process.env.EULER_API_KEY || process.env.SIGN_API_KEY,
        enableExtendedGiftInfo: false,
        processInitialData: false
    });
    const session = {
        username,
        connection,
        viewers: new Set(),
        status: { status: 'connecting', message: `Conectando a @${username}…`, username }
    };
    sessions.set(username, session);

    const broadcast = (event, payload) => {
        if (!session.closing) for (const viewer of session.viewers) viewer.emit(event, payload);
    };
    const person = data => ({ uniqueId: data.uniqueId, nickname: data.nickname });
    connection.on('chat', data => broadcast('chat-event', { ...person(data), comment: data.comment }));
    connection.on('follow', data => broadcast('follow-event', person(data)));
    connection.on('gift', data => {
        if (data.giftType === 1 && !data.repeatEnd) return;
        const repeatCount = Math.max(1, Number(data.repeatCount) || 1);
        broadcast('gift-event', {
            ...person(data),
            giftName: data.giftName || 'Regalo',
            diamondCount: (Number(data.diamondCount) || 0) * repeatCount,
            repeatCount
        });
    });
    connection.on('like', data => broadcast('like-event', { totalLikeCount: data.totalLikeCount }));
    connection.on('roomUser', data => broadcast('room-user-event', { viewerCount: data.viewerCount }));
    connection.on('error', () => {});
    connection.on('streamEnd', () => {
        if (session.closing) return;
        publishStatus(session, 'disconnected', 'El live ha finalizado.');
        closeSession(session, retryMs);
    });
    connection.on('disconnected', () => {
        if (session.closing || session.status.status !== 'connected') return;
        publishStatus(session, 'disconnected', 'Se perdió la conexión con TikTok. Puedes volver a intentarlo en unos segundos.');
        closeSession(session, retryMs);
    });
    Promise.resolve().then(() => connection.connect()).then(() => {
        if (!session.closing) publishStatus(session, 'connected');
    }).catch(() => {
        if (session.closing) return;
        publishStatus(session, 'error', 'No se pudo conectar. Comprueba que el usuario esté en vivo y vuelve a intentar en 15 segundos.');
        closeSession(session, retryMs);
    });
    return session;
}

io.on('connection', socket => {
    socket.on('connect-tiktok', data => {
        const username = typeof data?.username === 'string' ? data.username.trim().replace(/^@/, '').toLowerCase() : '';
        const statusError = message => socket.emit('status-update', { status: 'error', message });
        if (!/^[a-z0-9_.]{1,24}$/.test(username)) return statusError('Usuario inválido.');

        let session = sessions.get(username);
        if (session === socket.data.session && session) return socket.emit('status-update', session.status);
        leaveSession(socket);
        if (session?.closing) return statusError('Espera unos segundos antes de volver a intentar con este usuario.');
        if (!session) {
            if (sessions.size >= maxSessions) return statusError('El panel está ocupado. Inténtalo en unos segundos.');
            if (Date.now() < (socket.data.nextAttempt || 0)) return statusError('Espera unos segundos antes de abrir otro live.');
            socket.data.nextAttempt = Date.now() + 5000;
            try {
                session = createSession(username);
            } catch {
                return statusError('No se pudo iniciar la conexión con TikTok.');
            }
        }
        clearTimeout(session.idleTimer);
        session.viewers.add(socket);
        socket.data.session = session;
        socket.emit('status-update', session.status);
    });
    socket.on('leave-tiktok', () => {
        leaveSession(socket);
        socket.emit('status-update', { status: 'disconnected', message: 'Saliste del live.' });
    });
    socket.on('disconnect', () => leaveSession(socket));
});

if (require.main === module) {
    const port = process.env.PORT || 3000;
    server.listen(port, () => console.log(`Servidor corriendo en puerto ${port}`));
}

module.exports = server;
