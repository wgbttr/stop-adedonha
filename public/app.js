(() => {
  'use strict';
  const socket = io();

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

  const app = $('#app');
  const pid = localStorage.getItem('stop.pid') || (() => {
    const id = (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
      : Math.random().toString(36).slice(2) + Date.now().toString(36);
    localStorage.setItem('stop.pid', id);
    return id;
  })();
  let myName = localStorage.getItem('stop.name') || '';
  let muted = localStorage.getItem('stop.muted') === '1';
  let work = localStorage.getItem('sextoup.work') === '1';
  const W = (fun, job) => (work ? job : fun);
  const svgIcon = (svg) => 'data:image/svg+xml,' + encodeURIComponent(svg);
  const ICON_FUN = svgIcon("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🍻</text></svg>");
  const ICON_WORK = svgIcon("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><rect width='32' height='32' rx='4' fill='#217346'/><path d='M9 8l5 8-5 8h4l3-5 3 5h4l-5-8 5-8h-4l-3 5-3-5z' fill='#fff'/></svg>");
  function applyMode() {
    document.documentElement.classList.toggle('work', work);
    document.title = W('Sextoup! Adedonha online', 'Relatório_Trimestral_FINAL_v3.xlsx - Excel');
    $('#fav').href = W(ICON_FUN, ICON_WORK);
  }
  let S = null;
  let view = null;
  let offset = 0;
  let mine = { round: -1, data: {} };
  let started = false;
  let sentFinal = false;
  let sendTimer = null;
  let homeError = '';
  const inviteCode = (new URLSearchParams(location.search).get('sala') || '').toUpperCase().slice(0, 4);

  // ---------- util ----------
  function color(id) {
    let h = 0;
    for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return `hsl(${h % 360} 70% 55%)`;
  }
  const avatar = (id, name) => `<span class="av" style="background:${color(id)}">${esc((name || '?')[0].toUpperCase())}</span>`;
  const isHost = () => S && S.hostId === pid;
  const meIn = () => S && S.roundPlayers.includes(pid);

  let actx;
  function beep(freq = 660, dur = 0.1) {
    if (muted || work) return; // no modo trabalho, silêncio total
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      const o = actx.createOscillator();
      const g = actx.createGain();
      o.type = 'triangle';
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.18, actx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, actx.currentTime + dur);
      o.connect(g).connect(actx.destination);
      o.start();
      o.stop(actx.currentTime + dur);
    } catch { /* sem som, sem problema */ }
  }

  const joinRoom = (code, name) => new Promise((res) => socket.emit('join', { code, name, pid }, res));

  function resetToHome(err = '') {
    sessionStorage.removeItem('stop.room');
    history.replaceState(null, '', location.pathname);
    S = null;
    view = null;
    homeError = err;
    render();
  }

  // ---------- socket ----------
  socket.on('connect', async () => {
    $('#net').hidden = true;
    const code = sessionStorage.getItem('stop.room');
    if (code && myName) {
      const r = await joinRoom(code, myName);
      if (r && r.error) resetToHome(r.error);
    }
  });
  socket.on('disconnect', () => { $('#net').hidden = false; });
  socket.on('state', (s) => {
    offset = s.serverNow - Date.now();
    S = s;
    render();
  });
  socket.on('yourAnswers', (a) => {
    mine = { round: a.round, data: a.answers || {} };
    $$('#form input').forEach((inp) => { inp.value = mine.data[inp.dataset.cat] || ''; markField(inp); });
  });

  // ---------- render ----------
  function render() {
    renderTopbar();
    if (!S) {
      const connecting = sessionStorage.getItem('stop.room') && myName;
      const key = connecting ? 'connecting' : 'home';
      if (view !== key) {
        view = key;
        if (connecting) app.innerHTML = '<div class="card narrow center"><p class="muted">Entrando na sala…</p></div>';
        else renderHome();
      }
      return;
    }
    const st = S.state === 'collecting' ? 'playing' : S.state;
    const key = `${st}:${S.round}:${isHost() ? 'h' : ''}`;
    const full = key !== view;
    view = key;
    ({ lobby: renderLobby, playing: renderPlaying, review: renderReview, results: renderResults, ended: renderEnded })[st](full);
  }

  function formula() {
    if (!S) return '=SE(DIA.DA.SEMANA(HOJE())=6;"SEXTOU";"TRABALHAR")';
    const n = S.settings.categories.length;
    return ({
      lobby: `=CONT.SE(Equipe!A:A;"presente")  →  ${S.players.filter((p) => p.connected).length}`,
      playing: `=PROCV("${S.letter}";Categorias!A1:B${n};2;FALSO)`,
      collecting: `=PROCV("${S.letter}";Categorias!A1:B${n};2;FALSO)`,
      review: '=AUDITORIA(Respostas!A:Z;"conformidade")',
      results: `=SOMA(Pontos!B2:B${S.players.length + 1})`,
      ended: '=ORDEM(Total;Equipe;0)',
    })[S.state];
  }

  function renderTopbar() {
    applyMode();
    const top = $('#top');
    const sound = work ? '' : `<button class="btn tiny ghost" id="mute" title="Som">${muted ? '🔇' : '🔊'}</button>`;
    const sw = `<label class="switch" title="Disfarça o jogo de planilha (e desliga o som)">
        <input type="checkbox" id="worksw" ${work ? 'checked' : ''}>
        <span class="track"><span class="knob"></span></span><span class="swlbl">Modo trabalho</span></label>`;
    const right = !S ? sound : `
        <span class="pill">${W('Sala', 'Doc')} <b>${S.code}</b></span>
        ${isHost() && S.state !== 'lobby' ? `<button class="btn tiny ghost" id="endgame">${W('Encerrar partida', 'Fechar')}</button>` : ''}
        ${sound}
        <button class="btn tiny ghost" id="leave">Sair</button>`;
    const tabs = ['Arquivo', 'Página Inicial', 'Inserir', 'Layout da Página', 'Fórmulas', 'Dados', 'Revisão', 'Exibir', 'Ajuda'];
    top.innerHTML = `
      <div class="titlebar">
        <div class="brand fun-only">SEXTOU<span>P!</span></div>
        <div class="xl-title work-only"><span class="xl-icon">X</span><b>Relatório_Trimestral_FINAL_v3.xlsx</b><span class="xl-saved">· Salvo</span></div>
        <div class="topright">${right}${sw}</div>
      </div>
      <div class="xl-ribbon work-only">${tabs.map((t, i) => `<span class="${i === 1 ? 'on' : ''}">${t}</span>`).join('')}</div>
      <div class="xl-formula work-only"><span class="xl-name">${S ? 'B' + (S.round + 2) : 'A1'}</span><span class="fx">fx</span><span class="xl-f">${esc(formula())}</span></div>`;
    $('#worksw').onchange = (e) => {
      work = e.target.checked;
      localStorage.setItem('sextoup.work', work ? '1' : '0');
      view = null; // redesenha tudo no novo estilo
      render();
    };
    if (S) {
      $('#leave').onclick = () => {
        if (!confirm('Sair da sala?')) return;
        socket.emit('leave');
        resetToHome();
      };
      const eg = $('#endgame');
      if (eg) eg.onclick = () => { if (confirm('Encerrar a partida e voltar pro lobby? Os pontos serão zerados.')) socket.emit('lobby'); };
    }
    const mb = $('#mute');
    if (mb) mb.onclick = () => {
      muted = !muted;
      localStorage.setItem('stop.muted', muted ? '1' : '0');
      renderTopbar();
    };
  }

  // ---------- home ----------
  function renderHome() {
    app.innerHTML = `
      <div class="card narrow home">
        <div class="logo">${W('SEXTOU<span>P!</span>', 'Relatório de Produtividade — Q4')}</div>
        <p class="tag">${W('Sextou! Adedonha online pra jogar com a galera 🍻', 'Preencha o formulário consolidado da sua área.')}</p>
        <label class="lbl">Seu apelido
          <input id="name" maxlength="16" placeholder="Ex.: Zé da Esquina" autocomplete="nickname">
        </label>
        ${inviteCode ? `
          <button id="joinInvite" class="btn primary big wide">Entrar na sala ${esc(inviteCode)}</button>
          <div class="divider">ou</div>
          <button id="create" class="btn wide">Criar uma sala nova</button>` : `
          <button id="create" class="btn primary big wide">Criar sala</button>
          <div class="divider">ou entre numa sala</div>
          <form id="joinform" class="row">
            <input id="code" maxlength="4" placeholder="CÓDIGO" class="codeinput" autocomplete="off">
            <button class="btn">Entrar</button>
          </form>`}
        <p class="err" id="err">${esc(homeError)}</p>
        <details class="rules"><summary>Como joga?</summary>
          <ol>
            <li>Uma letra é sorteada. Escreva uma palavra começando com ela em cada categoria.</li>
            <li>Preencheu tudo? Aperte <b>STOP!</b> e a rodada acaba pra todo mundo. Se ninguém apertar, acaba no tempo.</li>
            <li>Na correção, vote contra respostas que não valem. Com a maioria dos votos, ela é anulada.</li>
            <li>Resposta única vale <b>10</b>, repetida vale <b>5</b>, em branco ou anulada vale <b>0</b>.</li>
          </ol>
        </details>
      </div>`;
    const name = $('#name');
    const err = $('#err');
    name.value = myName;
    const go = async (code, btn) => {
      const n = name.value.trim();
      if (!n) { err.textContent = 'Escolhe um apelido aí 🙂'; name.focus(); return; }
      myName = n;
      localStorage.setItem('stop.name', n);
      err.textContent = '';
      btn.disabled = true;
      beep(520, 0.05); // destrava o áudio no clique
      const r = await joinRoom(code, n);
      btn.disabled = false;
      if (r && r.error) { err.textContent = r.error; return; }
      homeError = '';
      sessionStorage.setItem('stop.room', r.code);
      history.replaceState(null, '', '?sala=' + r.code);
    };
    $('#create').onclick = (e) => go('', e.currentTarget);
    if (inviteCode) {
      $('#joinInvite').onclick = (e) => go(inviteCode, e.currentTarget);
    } else {
      $('#joinform').onsubmit = (e) => {
        e.preventDefault();
        const c = $('#code').value.trim().toUpperCase();
        if (c.length !== 4) { err.textContent = 'O código tem 4 letras.'; return; }
        go(c, e.submitter || $('#joinform button'));
      };
    }
    if (!name.value) name.focus();
  }

  // ---------- jogadores ----------
  function playersHTML() {
    const inGame = S.state !== 'lobby';
    const list = [...S.players];
    if (inGame) list.sort((a, b) => b.score - a.score);
    return `<h3>Jogadores <small>${list.filter((p) => p.connected).length}</small></h3>
      <ul class="plist">${list.map((p) => `
        <li class="${p.connected ? '' : 'off'} ${p.id === pid ? 'me' : ''}">
          ${avatar(p.id, p.name)}
          <span class="pn">${esc(p.name)}${p.id === S.hostId ? ' <span title="Anfitrião">👑</span>' : ''}${p.connected ? '' : ' <small>(off)</small>'}</span>
          ${S.state === 'review' && S.roundPlayers.includes(p.id) ? `<span title="${p.ready ? 'Pronto' : 'Corrigindo'}">${p.ready ? '✅' : '⏳'}</span>` : ''}
          ${inGame ? `<b class="sc">${p.score}</b>` : ''}
        </li>`).join('')}</ul>`;
  }

  // ---------- lobby ----------
  function renderLobby(full) {
    const host = isHost();
    if (full) {
      app.innerHTML = `<div class="layout">
        <section class="card">
          <div class="lobbyhead">
            <div><div class="muted small">Código da sala</div><div class="bigcode">${S.code}</div></div>
            <button class="btn" id="copy">🔗 Copiar convite</button>
          </div>
          <h3>Categorias <small id="catcount"></small></h3>
          ${host ? '<p class="muted small">Toque pra ligar/desligar. A ordem é a que você escolher.</p>' : ''}
          <div id="cats" class="chips"></div>
          ${host ? `<form id="addform" class="row">
            <input id="newcat" maxlength="30" placeholder="Inventar uma categoria…">
            <button class="btn">Adicionar</button></form>` : ''}
          <div id="opts" class="opts"></div>
          <div id="startarea" class="center"></div>
        </section>
        <aside class="card side" id="players"></aside>
      </div>`;
      $('#copy').onclick = async (e) => {
        const link = `${location.origin}/?sala=${S.code}`;
        try { await navigator.clipboard.writeText(link); e.currentTarget.textContent = '✅ Link copiado!'; }
        catch { prompt('Copia o link:', link); }
      };
      if (host) {
        $('#addform').onsubmit = (e) => {
          e.preventDefault();
          const inp = $('#newcat');
          const v = inp.value.trim();
          if (!v) return;
          const cats = S.settings.categories;
          if (cats.length >= S.options.maxCats) { alert(`Máximo de ${S.options.maxCats} categorias.`); return; }
          if (!cats.includes(v)) socket.emit('settings', { categories: [...cats, v] });
          inp.value = '';
        };
      }
    }
    const sel = S.settings.categories;
    const all = host ? [...sel.filter((c) => !S.pool.includes(c)), ...S.pool] : sel;
    $('#catcount').textContent = `(${sel.length})`;
    $('#cats').innerHTML = all.map((c) => {
      const i = sel.indexOf(c);
      return `<button class="chip ${i >= 0 ? 'on' : ''}" data-c="${esc(c)}" ${host ? '' : 'disabled'}>${i >= 0 ? `<i>${i + 1}</i>` : ''}${esc(c)}</button>`;
    }).join('');
    if (host) {
      $$('#cats .chip').forEach((b) => {
        b.onclick = () => {
          const c = b.dataset.c;
          let cats;
          if (sel.includes(c)) cats = sel.filter((x) => x !== c);
          else {
            if (sel.length >= S.options.maxCats) { alert(`Máximo de ${S.options.maxCats} categorias.`); return; }
            cats = [...sel, c];
          }
          if (!cats.length) return;
          socket.emit('settings', { categories: cats });
        };
      });
    }
    const opt = (arr, v, f) => arr.map((x) => `<option value="${x}" ${x === v ? 'selected' : ''}>${f(x)}</option>`).join('');
    const fmtTime = (t) => (t < 60 ? `${t}s` : t % 60 ? `${Math.floor(t / 60)}min${t % 60}s` : `${t / 60} min`);
    $('#opts').innerHTML = host ? `
      <label>Rodadas <select id="rounds">${opt(S.options.rounds, S.settings.rounds, (x) => x)}</select></label>
      <label>Tempo por rodada <select id="time">${opt(S.options.time, S.settings.time, fmtTime)}</select></label>`
      : `<span class="pill">${S.settings.rounds} rodadas</span><span class="pill">${fmtTime(S.settings.time)} por rodada</span>`;
    if (host) {
      $('#rounds').onchange = (e) => socket.emit('settings', { rounds: +e.target.value });
      $('#time').onchange = (e) => socket.emit('settings', { time: +e.target.value });
    }
    const enough = sel.length >= S.options.minCats;
    $('#startarea').innerHTML = host
      ? `<button id="start" class="btn primary big" ${enough ? '' : 'disabled'}>Começar partida ▶</button>
         ${enough ? '' : `<p class="muted small">Escolha pelo menos ${S.options.minCats} categorias.</p>`}`
      : '<p class="muted waiting">Esperando o anfitrião começar…</p>';
    if (host && enough) $('#start').onclick = () => socket.emit('start');
    $('#players').innerHTML = playersHTML();
  }

  // ---------- jogo ----------
  const letterOk = (v) => { const n = norm(v); return n && n[0] === S.letter.toLowerCase(); };
  function markField(inp) {
    const v = inp.value;
    inp.parentElement.classList.toggle('ok', !!norm(v) && letterOk(v));
    inp.parentElement.classList.toggle('bad', !!norm(v) && !letterOk(v));
  }
  const allOk = () => S.settings.categories.every((c) => letterOk(mine.data[c]));
  function updateStop() {
    const b = $('#stop');
    if (b) b.disabled = !(started && S.state === 'playing' && allOk());
  }
  function queueSend() {
    clearTimeout(sendTimer);
    sendTimer = setTimeout(() => socket.emit('answers', mine.data), 400);
  }
  function tryStop() {
    if (started && S.state === 'playing' && allOk()) {
      clearTimeout(sendTimer);
      socket.emit('stop', mine.data);
    }
  }

  function renderPlaying(full) {
    const playing = meIn();
    if (full) {
      if (mine.round !== S.round) mine = { round: S.round, data: {} };
      started = false;
      sentFinal = false;
      app.innerHTML = `<div class="layout">
        <section class="card play">
          <div class="playhead">
            <div class="letter">${S.letter}</div>
            <div class="phinfo">
              <div class="muted small">Rodada ${S.round} de ${S.settings.rounds}</div>
              <div class="timer" id="timer">--:--</div>
              <div class="bar"><i id="bar"></i></div>
            </div>
          </div>
          ${playing ? `
            <form id="form" class="fields" autocomplete="off">
              ${S.settings.categories.map((c) => `
                <label class="field"><span>${esc(c)}</span>
                  <input data-cat="${esc(c)}" maxlength="40" disabled spellcheck="false" autocapitalize="words" value="${esc(mine.data[c] || '')}">
                </label>`).join('')}
            </form>
            <button id="stop" class="btn stopbtn" disabled>${W('STOP!', 'Enviar relatório')}</button>
            <p class="muted small center">Preencha tudo com a letra <b>${S.letter}</b> pra liberar o STOP.</p>`
          : '<div class="spect">Você chegou no meio da rodada. Na próxima você joga! 🍿</div>'}
          <div id="banner" class="banner" hidden></div>
        </section>
        <aside class="card side" id="players"></aside>
      </div>
      <div id="countdown" class="countdown" hidden></div>`;
      if (playing) {
        const inputs = $$('#form input');
        inputs.forEach((inp, i) => {
          markField(inp);
          inp.addEventListener('input', () => {
            mine.data[inp.dataset.cat] = inp.value;
            markField(inp);
            updateStop();
            queueSend();
          });
          inp.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (inputs[i + 1]) inputs[i + 1].focus(); else tryStop();
          });
        });
        $('#form').onsubmit = (e) => e.preventDefault();
        $('#stop').onclick = tryStop;
      }
    }
    $('#players').innerHTML = playersHTML();
    if (S.state === 'collecting') {
      $$('#form input').forEach((i) => { i.disabled = true; });
      const b = $('#stop');
      if (b) b.disabled = true;
      $('#countdown').hidden = true;
      const banner = $('#banner');
      if (banner.hidden) {
        banner.hidden = false;
        banner.innerHTML = S.stoppedBy
          ? W(`<b>STOP!</b> ${esc(S.stoppedBy)} parou a rodada ✋`, `<b>${esc(S.stoppedBy)}</b> enviou o relatório. Consolidando…`)
          : W('<b>Tempo esgotado!</b> ⏰', '<b>Prazo encerrado.</b> Consolidando…');
        beep(300, 0.35);
      }
      if (!sentFinal && playing) {
        sentFinal = true;
        clearTimeout(sendTimer);
        socket.emit('answers', mine.data);
      }
      $('#timer').textContent = '0:00';
      $('#bar').style.width = '0%';
    }
    tick();
  }

  let lastCd = null;
  function tick() {
    if (!S || S.state !== 'playing') return;
    const now = Date.now() + offset;
    const cd = $('#countdown');
    if (now < S.startsAt) {
      const n = Math.ceil((S.startsAt - now) / 1000);
      if (cd) {
        cd.hidden = false;
        if (lastCd !== n) {
          lastCd = n;
          cd.innerHTML = `<div><small>${W(`Rodada ${S.round}`, 'Atualizando vínculos externos…')}</small><b>${n}</b></div>`;
          beep(440, 0.08);
        }
      }
    } else {
      if (cd && !cd.hidden) cd.hidden = true;
      if (!started) {
        started = true;
        lastCd = null;
        $$('#form input').forEach((i) => { i.disabled = false; });
        const first = $$('#form input').find((i) => !i.value) || $('#form input');
        if (first) first.focus();
        updateStop();
        beep(880, 0.2);
      }
    }
    const total = S.settings.time * 1000;
    const left = Math.max(0, Math.min(total, S.endsAt - Math.max(now, S.startsAt)));
    const secs = Math.ceil(left / 1000);
    const t = $('#timer');
    if (t) {
      t.textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
      t.classList.toggle('hurry', secs <= 10);
    }
    const bar = $('#bar');
    if (bar) bar.style.width = `${(left / total) * 100}%`;
  }
  setInterval(tick, 250);

  // ---------- correção ----------
  // Na correção as respostas são anônimas e embaralhadas (ordem fixa por rodada/categoria),
  // pra ninguém votar pela pessoa. No resumo da rodada os nomes aparecem.
  const seedOf = (s) => { let h = 2166136261; for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0; return h; };
  function catHTML(cat, entries, interactive) {
    let list = Object.entries(entries || {});
    if (interactive) list = list.sort((a, b) => seedOf(`${S.round}|${cat}|${a[0]}`) - seedOf(`${S.round}|${cat}|${b[0]}`));
    const rows = list.map(([id, e]) => {
      const own = id === pid;
      const voted = e.votes.includes(pid);
      const status = e.auto ? 'auto' : e.rejected ? 'rej' : 'ok';
      const why = e.auto === 'vazio' ? 'em branco' : e.auto === 'letra' ? 'letra errada'
        : e.rejected ? 'anulada' : e.points === 5 ? 'repetida' : 'única';
      const clickable = interactive && !own && !e.auto;
      return `<li class="ans ${status} ${own ? 'mine' : ''} ${voted ? 'voted' : ''} ${clickable ? 'vote' : ''}"
          data-pid="${esc(id)}" data-cat="${esc(cat)}" ${clickable ? `role="button" tabindex="0" title="${voted ? 'Tirar voto' : 'Votar que não vale'}"` : ''}>
        ${interactive ? (own ? avatar(pid, myName) : '<span class="av anon">?</span>') : avatar(id, e.name)}
        <span class="who">${interactive ? (own ? 'Você' : '') : esc(e.name)}</span>
        <span class="txt">${e.text ? esc(e.text) : '—'}</span>
        <span class="votes">${e.votes.length ? `👎 ${e.votes.length}` : ''}</span>
        <span class="pts"><b>${e.points ? '+' + e.points : '0'}</b><small>${why}</small></span>
      </li>`;
    }).join('');
    return `<div class="cat"><h3>${esc(cat)}</h3><ul>${rows}</ul></div>`;
  }

  function renderReview() {
    const canVote = meIn();
    const me = S.players.find((p) => p.id === pid);
    const need = S.players.filter((p) => p.connected && S.roundPlayers.includes(p.id));
    const nReady = need.filter((p) => p.ready).length;
    const y = window.scrollY;
    app.innerHTML = `<div class="layout">
      <section class="card">
        <div class="sectionhead">
          <div class="letter sm">${S.letter}</div>
          <div><h2>${W('Correção', 'Revisão de dados')}</h2>
            <p class="muted small">${canVote
              ? 'As respostas estão anônimas e embaralhadas. Toque numa resposta pra votar que ela <b>não vale</b>; com a maioria dos votos, ela é anulada. Toque de novo pra tirar o voto.'
              : 'Acompanhe a correção. Na próxima rodada você joga!'}</p></div>
        </div>
        ${S.settings.categories.map((c) => catHTML(c, S.review[c], canVote)).join('')}
        <div class="reviewbar">
          ${canVote ? `<button id="ready" class="btn ${me && me.ready ? '' : 'primary'}">${me && me.ready ? 'Pronto! (desfazer)' : 'Terminei de corrigir ✓'}</button>` : ''}
          ${isHost() ? '<button id="force" class="btn ghost">Fechar correção agora</button>' : ''}
          <span class="muted small">${nReady}/${need.length} prontos</span>
        </div>
      </section>
      <aside class="card side" id="players">${playersHTML()}</aside>
    </div>`;
    window.scrollTo(0, y);
    $$('.ans.vote').forEach((el) => {
      const act = () => socket.emit('vote', { pid: el.dataset.pid, cat: el.dataset.cat });
      el.onclick = act;
      el.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } };
    });
    const r = $('#ready');
    if (r) r.onclick = () => socket.emit('ready');
    const f = $('#force');
    if (f) f.onclick = () => socket.emit('force');
  }

  // ---------- resultados ----------
  function scoreTable(withRound) {
    const list = [...S.players].sort((a, b) => b.score - a.score);
    return `<table class="score"><thead><tr><th>#</th><th>Jogador</th>${withRound ? '<th>Rodada</th>' : ''}<th>Total</th></tr></thead><tbody>
      ${list.map((p, i) => `<tr class="${p.id === pid ? 'me' : ''}">
        <td>${i + 1}º</td>
        <td><div class="pcell">${avatar(p.id, p.name)} ${esc(p.name)}</div></td>
        ${withRound ? `<td class="plus">${p.roundPoints == null ? '—' : '+' + p.roundPoints}</td>` : ''}
        <td><b>${p.score}</b></td></tr>`).join('')}
    </tbody></table>`;
  }

  function renderResults(full) {
    const last = S.round >= S.settings.rounds;
    const open = $('.recap') && $('.recap').open;
    app.innerHTML = `<div class="layout one"><section class="card">
      <h2>${W('Fim da rodada', 'Fechamento do período')} ${S.round} <span class="muted">de ${S.settings.rounds}</span></h2>
      ${scoreTable(true)}
      <details class="recap" ${!full && open ? 'open' : ''}><summary>Ver as respostas da rodada (letra ${S.letter})</summary>
        ${S.settings.categories.map((c) => catHTML(c, S.review && S.review[c], false)).join('')}
      </details>
      <div class="center">${isHost()
        ? `<button id="next" class="btn primary big">${last ? 'Ver resultado final 🏆' : 'Próxima rodada →'}</button>`
        : '<p class="muted waiting">Esperando o anfitrião…</p>'}</div>
    </section></div>`;
    const n = $('#next');
    if (n) n.onclick = () => socket.emit('next');
    if (full) beep(660, 0.12);
  }

  function renderEnded(full) {
    const list = [...S.players].sort((a, b) => b.score - a.score);
    const [a, b, c] = list;
    const step = (p, place, cls) => (p ? `<div class="step ${cls}">
        ${avatar(p.id, p.name)}<div class="pname">${esc(p.name)}</div><div class="ppts">${p.score} pts</div>
        <div class="block">${place}</div></div>` : '<div class="step empty"></div>');
    app.innerHTML = `<div class="layout one"><section class="card center">
      <h2>${W('🏆 Fim de jogo!', 'Consolidado final')}</h2>
      ${a ? `<p class="winner">${esc(a.name)} ${W('venceu', 'bateu a meta')}${list[1] && list[1].score === a.score ? ' (empatado!)' : ''}!</p>` : ''}
      <div class="podium">${step(b, '2º', 'second')}${step(a, '1º', 'first')}${step(c, '3º', 'third')}</div>
      ${scoreTable(false)}
      ${isHost() ? '<button id="again" class="btn primary big">Jogar de novo ↺</button>' : '<p class="muted waiting">Esperando o anfitrião…</p>'}
    </section></div>`;
    const g = $('#again');
    if (g) g.onclick = () => socket.emit('lobby');
    if (full) { beep(523, 0.15); setTimeout(() => beep(659, 0.15), 150); setTimeout(() => beep(784, 0.3), 300); }
  }

  render();
})();
