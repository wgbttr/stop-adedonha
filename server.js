'use strict';
const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const app = express();
const server = http.createServer(app);
const io = new Server(server, { pingInterval: 10000, pingTimeout: 20000 });

app.use(express.static(path.join(__dirname, 'public')));
app.get('/healthz', (_req, res) => res.send('ok'));

// ---------- Configuração do jogo ----------
const LETTERS = 'ABCDEFGHIJLMNOPRSTUV'.split('');
const CATEGORY_POOL = [
  'Nome', 'Animal', 'Cor', 'Fruta', 'CEP (cidade, estado ou país)', 'Objeto',
  'Profissão', 'Minha sogra é...', 'Marca', 'Filme ou série', 'Comida',
  'Parte do corpo', 'Time de futebol', 'Celebridade', 'Esporte', 'Bebida',
  'Banda ou cantor', 'Personagem', 'Carro', 'Flor ou planta', 'Verbo',
  'Adjetivo', 'Instrumento musical', 'Desenho animado', 'App ou site',
  'Algo da cozinha', 'Doença', 'Novela',
];
const DEFAULT_CATEGORIES = CATEGORY_POOL.slice(0, 8);
const ROUND_OPTIONS = [3, 5, 7, 10];
const TIME_OPTIONS = [60, 90, 120, 180, 240];
const MAX_PLAYERS = 16;
const MAX_CATS = 15;
const MIN_CATS = 3;
const COUNTDOWN_MS = 3000;
const COLLECT_MS = 2000;

const rooms = new Map();

function norm(s) {
  return String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

function makeCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let c;
  do {
    c = Array.from({ length: 4 }, () => A[Math.floor(Math.random() * A.length)]).join('');
  } while (rooms.has(c));
  return c;
}

function createRoom() {
  const room = {
    code: makeCode(),
    hostId: null,
    players: new Map(),
    settings: { categories: [...DEFAULT_CATEGORIES], rounds: 5, time: 120 },
    state: 'lobby', // lobby | playing | collecting | review | results | ended
    round: 0,
    letter: null,
    usedLetters: [],
    startsAt: null,
    endsAt: null,
    stoppedBy: null,
    roundPlayers: [],
    answers: {},
    votes: {},
    ready: new Set(),
    lastRoundPoints: {},
    frozen: null,
    timer: null,
    lastActive: Date.now(),
  };
  rooms.set(room.code, room);
  return room;
}

const connectedPlayers = (room) => [...room.players.values()].filter((p) => p.connected);

function autoInvalid(room, text) {
  const n = norm(text);
  if (!n) return 'vazio';
  if (n[0] !== room.letter.toLowerCase()) return 'letra';
  return null;
}

// Avalia todas as respostas da rodada: anulação automática, votos e pontos.
function evaluate(room) {
  const result = {};
  const voters = room.roundPlayers.filter((id) => room.players.get(id)?.connected);
  for (const cat of room.settings.categories) {
    const entries = {};
    const counts = {};
    for (const pid of room.roundPlayers) {
      const text = String(room.answers[pid]?.[cat] || '').trim().replace(/\s+/g, ' ');
      const auto = autoInvalid(room, text);
      const votes = [...(room.votes[pid + '|' + cat] || [])];
      const others = voters.filter((v) => v !== pid).length;
      const rejected = !!auto || (others > 0 && votes.length * 2 > others);
      entries[pid] = {
        name: room.players.get(pid)?.name || '?',
        text, auto, votes, rejected, points: 0,
      };
      if (!rejected) counts[norm(text)] = (counts[norm(text)] || 0) + 1;
    }
    for (const pid in entries) {
      const e = entries[pid];
      if (!e.rejected) e.points = counts[norm(e.text)] > 1 ? 5 : 10;
    }
    result[cat] = entries;
  }
  return result;
}

function snapshot(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    state: room.state,
    round: room.round,
    letter: room.letter,
    startsAt: room.startsAt,
    endsAt: room.endsAt,
    serverNow: Date.now(),
    stoppedBy: room.stoppedBy,
    settings: room.settings,
    pool: CATEGORY_POOL,
    options: { rounds: ROUND_OPTIONS, time: TIME_OPTIONS, minCats: MIN_CATS, maxCats: MAX_CATS },
    roundPlayers: room.roundPlayers,
    players: [...room.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      score: p.score,
      connected: p.connected,
      ready: room.ready.has(p.id),
      roundPoints: room.lastRoundPoints[p.id] ?? null,
    })),
    review: room.state === 'review' ? evaluate(room)
      : (room.state === 'results' || room.state === 'ended') ? room.frozen : null,
  };
}

const broadcast = (room) => io.to(room.code).emit('state', snapshot(room));

function startRound(room) {
  clearTimeout(room.timer);
  const avail = LETTERS.filter((l) => !room.usedLetters.includes(l));
  const pool = avail.length ? avail : LETTERS;
  room.letter = pool[Math.floor(Math.random() * pool.length)];
  room.usedLetters.push(room.letter);
  room.round += 1;
  room.state = 'playing';
  room.answers = {};
  room.votes = {};
  room.ready.clear();
  room.stoppedBy = null;
  room.frozen = null;
  room.lastRoundPoints = {};
  room.roundPlayers = connectedPlayers(room).map((p) => p.id);
  room.startsAt = Date.now() + COUNTDOWN_MS;
  room.endsAt = room.startsAt + room.settings.time * 1000;
  room.timer = setTimeout(() => endRound(room, null), room.endsAt - Date.now());
  broadcast(room);
}

function endRound(room, stopperId) {
  if (room.state !== 'playing') return;
  clearTimeout(room.timer);
  room.state = 'collecting';
  room.stoppedBy = stopperId ? room.players.get(stopperId)?.name || null : null;
  broadcast(room);
  // dá um tempinho pros clientes mandarem as respostas finais
  room.timer = setTimeout(() => {
    if (room.state !== 'collecting') return;
    room.state = 'review';
    room.ready.clear();
    broadcast(room);
  }, COLLECT_MS);
}

function finishReview(room) {
  if (room.state !== 'review') return;
  const ev = evaluate(room);
  room.lastRoundPoints = {};
  for (const pid of room.roundPlayers) room.lastRoundPoints[pid] = 0;
  for (const cat in ev) for (const pid in ev[cat]) room.lastRoundPoints[pid] += ev[cat][pid].points;
  for (const pid in room.lastRoundPoints) {
    const p = room.players.get(pid);
    if (p) p.score += room.lastRoundPoints[pid];
  }
  room.frozen = ev;
  room.state = 'results';
  room.ready.clear();
  broadcast(room);
}

function checkReady(room) {
  if (room.state !== 'review') return;
  const need = room.roundPlayers.filter((id) => room.players.get(id)?.connected);
  if (need.length && need.every((id) => room.ready.has(id))) finishReview(room);
}

function toLobby(room) {
  clearTimeout(room.timer);
  room.state = 'lobby';
  room.round = 0;
  room.usedLetters = [];
  room.letter = null;
  room.roundPlayers = [];
  room.answers = {};
  room.votes = {};
  room.ready.clear();
  room.lastRoundPoints = {};
  room.frozen = null;
  for (const [id, p] of room.players) {
    if (!p.connected) room.players.delete(id);
    else p.score = 0;
  }
  broadcast(room);
}

function ensureHost(room) {
  if (room.players.get(room.hostId)?.connected) return;
  const next = connectedPlayers(room)[0];
  if (next) room.hostId = next.id;
}

function sanitizeAnswers(room, a) {
  const out = {};
  if (a && typeof a === 'object') {
    for (const c of room.settings.categories) {
      if (typeof a[c] === 'string') out[c] = a[c].slice(0, 40);
    }
  }
  return out;
}

// ---------- Sockets ----------
io.on('connection', (socket) => {
  const ctx = () => {
    const room = rooms.get(socket.data.code);
    if (!room) return {};
    const p = room.players.get(socket.data.pid);
    if (!p) return {};
    room.lastActive = Date.now();
    return { room, p, isHost: room.hostId === p.id };
  };

  socket.on('join', (data, ack) => {
    if (typeof ack !== 'function') ack = () => {};
    const name = String(data?.name || '').trim().replace(/\s+/g, ' ').slice(0, 16);
    const pid = String(data?.pid || '').slice(0, 64);
    if (!name) return ack({ error: 'Digite um apelido.' });
    if (!pid) return ack({ error: 'Erro de sessão, recarregue a página.' });

    let room;
    if (data?.code) {
      room = rooms.get(String(data.code).toUpperCase().trim());
      if (!room) return ack({ error: 'Sala não encontrada. Confere o código?' });
    } else {
      room = createRoom();
    }

    let p = room.players.get(pid);
    if (!p) {
      if (room.players.size >= MAX_PLAYERS) return ack({ error: 'Sala cheia.' });
      p = { id: pid, name, score: 0, connected: true, socketId: socket.id };
      room.players.set(pid, p);
    }
    p.name = name;
    p.connected = true;
    p.socketId = socket.id;

    if (socket.data.code && socket.data.code !== room.code) socket.leave(socket.data.code);
    socket.data.code = room.code;
    socket.data.pid = pid;
    socket.join(room.code);
    if (!room.hostId) room.hostId = pid;
    ensureHost(room);
    room.lastActive = Date.now();

    ack({ ok: true, code: room.code });
    if ((room.state === 'playing' || room.state === 'collecting') && room.answers[pid]) {
      socket.emit('yourAnswers', { round: room.round, answers: room.answers[pid] });
    }
    broadcast(room);
  });

  socket.on('settings', (s) => {
    const { room, isHost } = ctx();
    if (!room || !isHost || room.state !== 'lobby') return;
    if (Array.isArray(s?.categories)) {
      const cats = [...new Set(s.categories
        .map((c) => String(c).trim().replace(/\s+/g, ' ').slice(0, 30))
        .filter(Boolean))].slice(0, MAX_CATS);
      if (cats.length) room.settings.categories = cats;
    }
    if (ROUND_OPTIONS.includes(+s?.rounds)) room.settings.rounds = +s.rounds;
    if (TIME_OPTIONS.includes(+s?.time)) room.settings.time = +s.time;
    broadcast(room);
  });

  socket.on('start', () => {
    const { room, isHost } = ctx();
    if (!room || !isHost || room.state !== 'lobby') return;
    if (room.settings.categories.length < MIN_CATS) return;
    for (const p of room.players.values()) p.score = 0;
    room.round = 0;
    room.usedLetters = [];
    startRound(room);
  });

  socket.on('answers', (a) => {
    const { room, p } = ctx();
    if (!room || !['playing', 'collecting'].includes(room.state)) return;
    if (!room.roundPlayers.includes(p.id)) return;
    room.answers[p.id] = sanitizeAnswers(room, a);
  });

  socket.on('stop', (a) => {
    const { room, p } = ctx();
    if (!room || room.state !== 'playing' || !room.roundPlayers.includes(p.id)) return;
    room.answers[p.id] = sanitizeAnswers(room, a);
    if (Date.now() < room.startsAt) return;
    const ok = room.settings.categories.every((c) => !autoInvalid(room, room.answers[p.id][c]));
    if (ok) endRound(room, p.id);
  });

  socket.on('vote', (v) => {
    const { room, p } = ctx();
    if (!room || room.state !== 'review' || !room.roundPlayers.includes(p.id)) return;
    const target = String(v?.pid || '');
    const cat = String(v?.cat || '');
    if (target === p.id || !room.roundPlayers.includes(target)) return;
    if (!room.settings.categories.includes(cat)) return;
    const k = target + '|' + cat;
    const set = room.votes[k] || (room.votes[k] = new Set());
    if (set.has(p.id)) set.delete(p.id); else set.add(p.id);
    broadcast(room);
  });

  socket.on('ready', () => {
    const { room, p } = ctx();
    if (!room || room.state !== 'review' || !room.roundPlayers.includes(p.id)) return;
    if (room.ready.has(p.id)) room.ready.delete(p.id); else room.ready.add(p.id);
    broadcast(room);
    checkReady(room);
  });

  socket.on('force', () => {
    const { room, isHost } = ctx();
    if (room && isHost) finishReview(room);
  });

  socket.on('next', () => {
    const { room, isHost } = ctx();
    if (!room || !isHost || room.state !== 'results') return;
    if (room.round >= room.settings.rounds) {
      room.state = 'ended';
      broadcast(room);
    } else {
      startRound(room);
    }
  });

  socket.on('lobby', () => {
    const { room, isHost } = ctx();
    if (room && isHost) toLobby(room);
  });

  socket.on('leave', () => {
    const { room, p } = ctx();
    if (!room) return;
    room.players.delete(p.id);
    room.roundPlayers = room.roundPlayers.filter((id) => id !== p.id);
    room.ready.delete(p.id);
    socket.leave(room.code);
    socket.data.code = null;
    ensureHost(room);
    broadcast(room);
    checkReady(room);
  });

  socket.on('disconnect', () => {
    const room = rooms.get(socket.data.code);
    if (!room) return;
    const p = room.players.get(socket.data.pid);
    if (!p || p.socketId !== socket.id) return;
    p.connected = false;
    broadcast(room);
    checkReady(room);
    // tolerância pra reconexão (celular bloqueado, wifi caindo...)
    setTimeout(() => {
      if (p.connected || !rooms.has(room.code)) return;
      if (room.state === 'lobby') room.players.delete(p.id);
      ensureHost(room);
      broadcast(room);
    }, 15000);
  });
});

// limpa salas abandonadas
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    if (connectedPlayers(room).length === 0 && now - room.lastActive > 30 * 60 * 1000) {
      clearTimeout(room.timer);
      rooms.delete(code);
    }
  }
}, 5 * 60 * 1000);

server.listen(PORT, () => console.log(`Sextoup! rodando na porta ${PORT}`));
