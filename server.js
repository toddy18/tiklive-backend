const express = require('express');
const { createServer } = require('node:http');
const { join } = require('node:path');
const { Server } = require('socket.io');
const { TikTokLiveConnection, UserOfflineError } = require('tiktok-live-connector');

const app = express();
app.get('/', (req, res) => res.sendFile(join(__dirname, 'public', 'index.html')));

const server = createServer(app);
const io = new Server(server, { transports: ['websocket'] });

io.on('connection', (socket) => {
    let activeConnection;

    function disconnectTikTok() {
        const connection = activeConnection;
        activeConnection = undefined;
        if (connection) void connection.disconnect().catch(() => {});
    }

    socket.on('connect-tiktok', async (data) => {
        const username = typeof data?.username === 'string' ? data.username.trim().replace(/^@/, '') : '';
        if (!/^[a-zA-Z0-9_.]{1,24}$/.test(username)) {
            socket.emit('status-update', { status: 'error', message: 'Ingresa un nombre de usuario válido de TikTok.' });
            return;
        }

        disconnectTikTok();
        let connection;
        try {
            connection = new TikTokLiveConnection(username, { apiKey: process.env.EULER_API_KEY });
            activeConnection = connection;

            const forward = (source, event, payload) => {
                connection.on(source, (data) => {
                    if (activeConnection !== connection) return;
                    const mapped = payload(data);
                    if (mapped) socket.emit(event, mapped);
                });
            };
            const userId = (data) => data.user?.displayId || data.user?.nickname || 'usuario';

            forward('chat', 'chat-event', (data) => ({ uniqueId: userId(data), comment: data.comment }));
            forward('follow', 'follow-event', (data) => ({ uniqueId: userId(data) }));
            forward('like', 'like-event', (data) => ({ totalLikeCount: Number(data.total) || 0 }));
            forward('roomUser', 'room-user-event', (data) => ({ viewerCount: Number(data.total) || 0 }));
            forward('gift', 'gift-event', (data) => {
                const gift = data.gift;
                if ((gift?.combo || gift?.type === 1) && !data.repeatEnd) return;
                const repeatCount = Number(data.repeatCount) || 1;
                return {
                    uniqueId: userId(data),
                    giftName: gift?.name || 'un regalo',
                    diamondCount: (Number(gift?.diamondCount) || 0) * repeatCount,
                    repeatCount
                };
            });

            connection.on('error', () => console.warn('El conector de TikTok informó un error.'));
            connection.on('streamEnd', () => {
                if (activeConnection !== connection) return;
                disconnectTikTok();
                socket.emit('status-update', { status: 'disconnected', message: 'El Live ha finalizado.' });
            });
            connection.on('disconnected', () => {
                if (activeConnection !== connection) return;
                activeConnection = undefined;
                socket.emit('status-update', { status: 'disconnected', message: 'Se perdió la conexión con TikTok. Vuelve a conectar.' });
            });

            await connection.connect();
            if (activeConnection === connection) socket.emit('status-update', { status: 'connected', username });
        } catch (error) {
            if (connection && activeConnection !== connection) return;
            disconnectTikTok();
            const message = error instanceof UserOfflineError
                ? 'Ese usuario no está transmitiendo en vivo en TikTok.'
                : 'No se pudo abrir la transmisión de TikTok. Comprueba el usuario y que esté en vivo.';
            socket.emit('status-update', { status: 'error', message });
        }
    });

    socket.on('disconnect', disconnectTikTok);
});

module.exports = server;

if (require.main === module) {
    server.listen(process.env.PORT || 3000);
}
