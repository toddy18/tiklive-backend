const element = id => document.getElementById(id);
const synth = window.speechSynthesis;
const AudioEngine = window.AudioContext || window.webkitAudioContext;
const vipVoices = new Map();
const speechQueue = [];
const soundPresets = { chime: [523, 784], spark: [659, 880, 1175] };
const filters = document.querySelectorAll('[data-filter]');
let currentTab = 'all';
let voices = [];
let currentSpeech;
let audioContext;
let soundGain;
let activeSound;
let totalFollowers = 0;
let totalDiamonds = 0;
let liveUsername = '';

function audioMessage(message) {
    element('audioStatus').textContent = message;
}

function loadVoices() {
    voices = synth.getVoices();
    for (const id of ['voiceSelect', 'vipVoiceSelect']) {
        const select = element(id);
        const previous = select.value;
        select.replaceChildren(new Option('Predeterminada', ''));
        for (const voice of voices) select.add(new Option(`${voice.name} (${voice.lang})`, voice.voiceURI));
        if (voices.some(voice => voice.voiceURI === previous)) select.value = previous;
    }
}

if (synth) {
    synth.addEventListener('voiceschanged', loadVoices);
    loadVoices();
} else {
    element('testVoice').disabled = true;
    audioMessage('Este navegador no ofrece lectura en voz alta. Todavía puedes usar los sonidos.');
}

for (const [id, suffix] of [['voiceRate', '×'], ['voicePitch', ''], ['voiceVolume', ' %'], ['soundVolume', ' %']]) {
    element(id).addEventListener('input', event => {
        const value = event.target.valueAsNumber;
        element(`${id}Value`).value = `${suffix === ' %' ? value : value.toFixed(1)}${suffix}`;
        if (id === 'soundVolume' && soundGain) soundGain.gain.value = value / 100;
    });
}

function displayName(data) {
    return element('nameStyle').value === 'nickname'
        ? data.nickname || data.uniqueId : data.uniqueId || data.nickname;
}

function clearSpeech() {
    speechQueue.length = 0;
    currentSpeech = null;
    synth?.cancel();
}

function readNext() {
    if (currentSpeech) return;
    const entry = speechQueue.shift();
    if (!entry) return;
    const utterance = new SpeechSynthesisUtterance(entry.text);
    const choice = vipVoices.get(entry.username) || element('voiceSelect').value;
    const voice = voices.find(candidate => candidate.voiceURI === choice);
    utterance.lang = voice?.lang || 'es';
    if (voice) utterance.voice = voice;
    utterance.rate = element('voiceRate').valueAsNumber;
    utterance.pitch = element('voicePitch').valueAsNumber;
    utterance.volume = element('voiceVolume').valueAsNumber / 100;
    currentSpeech = utterance;
    const advance = () => {
        if (currentSpeech !== utterance) return;
        currentSpeech = null;
        readNext();
    };
    utterance.onend = advance;
    utterance.onerror = event => {
        if (currentSpeech === utterance && event.error === 'not-allowed') {
            audioMessage('El navegador bloqueó la voz. Pulsa Probar voz para activarla.');
            clearSpeech();
        } else {
            advance();
        }
    };
    synth.speak(utterance);
}

function speak(kind, data, text) {
    if (!synth || !text?.trim() || element('voiceVolume').valueAsNumber === 0) return;
    if (kind === 'chat' && speechQueue.length >= 3) return;
    const name = element('readName').checked && displayName(data);
    const entry = { kind, username: (data.uniqueId || '').toLowerCase(), text: `${name ? `${name}: ` : ''}${text}`.trim().slice(0, 200) };
    if (kind === 'chat') {
        speechQueue.push(entry);
    } else {
        const firstChat = speechQueue.findIndex(item => item.kind === 'chat');
        if (firstChat === -1) speechQueue.push(entry);
        else speechQueue.splice(firstChat, 0, entry);
        if (speechQueue.length > 3) speechQueue.splice(firstChat === -1 ? 0 : 3, 1);
    }
    readNext();
}

element('testVoice').addEventListener('click', () => {
    clearSpeech();
    speak('test', { uniqueId: 'luna', nickname: 'Luna' }, 'Esta es una prueba de voz de TikLive.');
});

element('vipForm').addEventListener('submit', event => {
    event.preventDefault();
    const field = element('vipUser');
    const username = field.value.trim().replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9_.]{1,24}$/.test(username)) return audioMessage('Escribe un usuario de TikTok válido.');
    const choice = element('vipVoiceSelect').value;
    if (choice) vipVoices.set(username, choice);
    else vipVoices.delete(username);
    element('vipList').textContent = [...vipVoices.keys()].map(user => `@${user}`).join(' · ');
    field.value = '';
    audioMessage(choice ? `Voz asignada a @${username}.` : `@${username} usa la voz general.`);
});

function prepareAudio() {
    if (!AudioEngine) return Promise.reject(new Error('Audio no disponible'));
    if (!audioContext) {
        audioContext = new AudioEngine();
        soundGain = audioContext.createGain();
        soundGain.gain.value = element('soundVolume').valueAsNumber / 100;
        soundGain.connect(audioContext.destination);
    }
    return audioContext.state === 'running' ? Promise.resolve() : audioContext.resume();
}

function stopSound() {
    if (!activeSound) return;
    for (const node of activeSound.nodes) node.disconnect();
    for (const source of activeSound.sources) source.stop();
    activeSound = null;
}

function stopAudio() {
    clearSpeech();
    stopSound();
}

element('stopAudio').addEventListener('click', stopAudio);

function addAlertSound(kind, buttonId) {
    const select = element(`${kind}Sound`);
    const picker = element(`${kind}File`);
    const customOption = new Option('Archivo propio', 'custom');
    let buffer;

    picker.addEventListener('change', async () => {
        const file = picker.files[0];
        if (!file) return;
        try {
            if (file.size > 5 * 1024 * 1024) throw new Error('El archivo supera los 5 MB.');
            const ready = prepareAudio();
            await ready;
            const decoded = await audioContext.decodeAudioData(await file.arrayBuffer());
            if (picker.files[0] !== file) return;
            if (decoded.duration > 15) throw new Error('El sonido supera los 15 segundos.');
            buffer = decoded;
            customOption.textContent = `Archivo: ${file.name}`;
            if (!customOption.parentNode) select.add(customOption);
            select.value = 'custom';
            audioMessage(`Sonido cargado: ${file.name}`);
        } catch (error) {
            if (picker.files[0] !== file) return;
            picker.value = '';
            audioMessage(error.name === 'Error' ? error.message : 'No se pudo leer ese audio. Prueba un MP3 o WAV compatible.');
        }
    });

    function play(preview = false) {
        if (select.value === 'off') {
            if (preview) audioMessage('Esta alerta está configurada sin sonido.');
            return;
        }
        if (preview) stopSound();
        if (activeSound || !audioContext || audioContext.state !== 'running' || soundGain.gain.value === 0) return;
        const sound = { nodes: [], sources: [] };
        activeSound = sound;
        const start = audioContext.currentTime;
        if (select.value === 'custom' && buffer) {
            const source = audioContext.createBufferSource();
            source.buffer = buffer;
            source.connect(soundGain);
            sound.sources.push(source);
            sound.nodes.push(source);
            source.start();
        } else {
            soundPresets[select.value].forEach((frequency, index) => {
                const oscillator = audioContext.createOscillator();
                const envelope = audioContext.createGain();
                const noteStart = start + index * 0.095;
                oscillator.frequency.value = frequency;
                envelope.gain.setValueAtTime(0.001, noteStart);
                envelope.gain.exponentialRampToValueAtTime(0.22, noteStart + 0.015);
                envelope.gain.exponentialRampToValueAtTime(0.001, noteStart + 0.21);
                oscillator.connect(envelope).connect(soundGain);
                sound.sources.push(oscillator);
                sound.nodes.push(oscillator, envelope);
                oscillator.start(noteStart);
                oscillator.stop(noteStart + 0.21);
            });
        }
        sound.sources.at(-1).onended = () => {
            if (activeSound !== sound) return;
            for (const node of sound.nodes) node.disconnect();
            activeSound = null;
        };
    }

    element(buttonId).addEventListener('click', async () => {
        try {
            await prepareAudio();
            audioMessage(soundGain.gain.value === 0 ? 'Sube el volumen de alertas para escuchar la prueba.' : 'Probando sonido…');
            play(true);
        } catch {
            audioMessage('No se pudo activar el audio en este navegador.');
        }
    });
    return play;
}

const playFollow = addAlertSound('follow', 'testFollow');
const playGift = addAlertSound('gift', 'testGift');

function addFeedItem(type, username, text) {
    const list = element('feedList');
    const item = document.createElement('div');
    const name = document.createElement('span');
    name.className = 'username';
    name.textContent = username ? `@${username}` : 'Espectador';
    item.className = `feed-item ${type}`;
    item.dataset.type = type;
    item.hidden = currentTab !== 'all' && currentTab !== type;
    item.append(name, text);
    list.prepend(item);
    if (list.childElementCount > 50) list.lastElementChild.remove();
}

for (const button of filters) {
    button.addEventListener('click', () => {
        currentTab = button.dataset.filter;
        for (const filter of filters) {
            filter.classList.toggle('active', filter === button);
            filter.setAttribute('aria-pressed', filter === button);
        }
        for (const item of element('feedList').children) {
            item.hidden = currentTab !== 'all' && currentTab !== item.dataset.type;
        }
    });
}

function showOverlayAlert(text) {
    if (element('overlayView').style.display !== 'flex') return;
    const container = element('overlayAlerts');
    if (container.childElementCount >= 5) container.firstElementChild.remove();
    const alertBox = document.createElement('div');
    alertBox.className = 'floating-alert';
    alertBox.textContent = text;
    container.appendChild(alertBox);
    setTimeout(() => alertBox.remove(), 4000);
}

function toggleModal(id) {
    const modal = element(id);
    modal.style.display = modal.style.display === 'flex' ? 'none' : 'flex';
}

function toggleOverlay() {
    const overlay = element('overlayView');
    const isOpen = overlay.style.display === 'flex';
    overlay.style.display = isOpen ? 'none' : 'flex';
    element('mainContainer').style.display = isOpen ? 'flex' : 'none';
    element('mainHeader').style.display = isOpen ? 'flex' : 'none';
}

function setStatus(status, message) {
    element('statusIndicator').style.background = status === 'connected' ? '#00f2fe' : status === 'connecting' ? '#f59e0b' : '#ef4444';
    element('statusText').textContent = message;
}

function setupLive(socket) {
    socket.on('connect', () => {
        element('btnConnect').disabled = false;
        setStatus('waiting', 'Listo para conectar a TikTok');
    });
    function connectionLost() {
        stopAudio();
        element('btnConnect').disabled = true;
        element('btnDisconnect').hidden = true;
        setStatus('error', 'Sin conexión con el panel. Reconectando…');
    }
    socket.on('connect_error', connectionLost);
    socket.on('disconnect', connectionLost);

    element('btnConnect').addEventListener('click', () => {
        const username = element('inputUsername').value.trim().replace(/^@/, '').toLowerCase();
        if (!/^[a-z0-9_.]{1,24}$/.test(username)) return setStatus('error', 'Ingresa un usuario de TikTok válido.');
        if (!socket.connected) return;
        prepareAudio().catch(() => audioMessage('No se pudo activar el sonido en este navegador.'));
        element('btnConnect').disabled = true;
        socket.emit('connect-tiktok', { username });
    });
    element('btnDisconnect').addEventListener('click', () => {
        stopAudio();
        socket.emit('leave-tiktok');
    });
    socket.on('status-update', data => {
        const isLive = data.status === 'connected';
        const connecting = data.status === 'connecting';
        element('btnConnect').disabled = connecting;
        element('btnDisconnect').hidden = !isLive && !connecting;
        if (data.username && liveUsername !== data.username) {
            liveUsername = data.username;
            stopAudio();
            totalFollowers = totalDiamonds = 0;
            for (const id of ['followerCount', 'diamondCount', 'likeCount', 'viewerCount']) element(id).textContent = '0';
            element('feedList').replaceChildren();
            element('overlayAlerts').replaceChildren();
        }
        setStatus(data.status, isLive ? `En vivo: @${data.username}` : data.message || 'Desconectado');
    });
    socket.on('chat-event', data => {
        addFeedItem('chat', data.uniqueId, `: ${data.comment}`);
        if (element('readChat').checked) speak('chat', data, data.comment);
    });
    socket.on('gift-event', data => {
        totalDiamonds += data.diamondCount;
        element('diamondCount').textContent = totalDiamonds;
        const message = ` envió ${data.giftName} (×${data.repeatCount})`;
        addFeedItem('gift', data.uniqueId, `${message} · ${data.diamondCount} monedas`);
        showOverlayAlert(`@${data.uniqueId}${message}`);
        playGift();
        if (element('readGift').checked) speak('gift', data, `Regalo: ${data.giftName}, cantidad ${data.repeatCount}.`);
    });
    socket.on('follow-event', data => {
        element('followerCount').textContent = ++totalFollowers;
        addFeedItem('follow', data.uniqueId, ' comenzó a seguirte.');
        showOverlayAlert(`@${data.uniqueId} comenzó a seguirte.`);
        playFollow();
        if (element('readFollow').checked) speak('follow', data, 'Nuevo seguidor.');
    });
    socket.on('like-event', data => { element('likeCount').textContent = data.totalLikeCount; });
    socket.on('room-user-event', data => { element('viewerCount').textContent = data.viewerCount; });
}

if (window.io) setupLive(window.io({ transports: ['websocket'] }));
else setStatus('error', 'El servicio de conexión no está disponible.');
