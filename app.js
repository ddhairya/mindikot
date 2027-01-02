const { useState, useEffect, useRef } = React;
const {
  SUITS: GAME_SUITS,
  createDeck,
  dealCards,
  getLegalCards,
  getProvisionalHathWinner,
  chooseBotCard
} = window.GameEngine;

function normalizeTeamMindiCards(cards) {
  return [0, 1].map(team => {
    const collected = cards?.[team];
    if (Array.isArray(collected)) return collected;
    if (collected && typeof collected === 'object') {
      return Object.keys(collected)
        .sort((left, right) => Number(left) - Number(right))
        .map(key => collected[key]);
    }
    // Realtime Database stores empty arrays as null. Keep the UI state renderable.
    return [];
  });
}


const CARD_LANDING_DELAY_MS = 140;
const HATH_COLLECTION_DELAY_MS = 900;
const BOT_TURN_DELAY_MS = 650;
const ROUND_START_DELAY_MS = 500;

function CardView({ card, onClick, disabled, isWinning, small, compact }) {
  if (!card) return null;
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`relative bg-white rounded-lg shadow-md border-2 flex flex-col items-center justify-center transition-all
        ${small ? 'w-8 h-11 p-0.5 text-[11px] sm:w-9 sm:h-13' : compact ? 'w-6 h-9 p-0.5 text-[9px] sm:w-9 sm:h-13 sm:p-1 sm:text-[10px]' : 'w-14 h-20 sm:w-16 sm:h-24 text-sm'}
        ${isWinning ? 'border-amber-400 ring-2 ring-amber-300 scale-105' : 'border-slate-300'}
        ${card.isMindi ? 'bg-amber-50' : ''}
        ${disabled ? 'opacity-45 cursor-not-allowed' : 'hover:-translate-y-2 cursor-pointer active:scale-95'}
      `}
    >
      <div className={`font-extrabold leading-none ${card.color} ${compact ? 'text-base sm:text-xl' : small ? 'text-sm sm:text-base' : 'text-3xl sm:text-4xl'}`}>
        {card.label}
      </div>
      <div className={`font-semibold leading-none ${card.color} ${compact ? 'text-[11px] sm:text-sm' : small ? 'text-sm sm:text-base' : 'text-lg sm:text-xl'}`}>
        {card.symbol}
      </div>
    </button>
  );
}

function roundedPolygonPath(points, radius = 7) {
  const corners = points.map((point, index) => {
    const previous = points[(index - 1 + points.length) % points.length];
    const next = points[(index + 1) % points.length];
    const pointToward = (target) => {
      const dx = target[0] - point[0];
      const dy = target[1] - point[1];
      const distance = Math.hypot(dx, dy);
      const inset = Math.min(radius, distance / 2);
      return [point[0] + dx / distance * inset, point[1] + dy / distance * inset];
    };
    return { start: pointToward(previous), end: pointToward(next), point };
  });

  const format = ([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`;
  return corners.reduce((path, corner, index) => {
    const nextStart = corners[(index + 1) % corners.length].start;
    return `${path} Q ${format(corner.point)} ${format(corner.end)} L ${format(nextStart)}`;
  }, `M ${format(corners[0].start)}`) + ' Z';
}

function insetPolygon(points, scale = 0.965) {
  return points.map(([x, y]) => [50 + (x - 50) * scale, 50 + (y - 50) * scale]);
}

function playCardSound() {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;

    const context = playCardSound.context || (playCardSound.context = new AudioContextClass());
    if (context.state === 'suspended') context.resume();

    const duration = 0.045;
    const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * duration), context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let index = 0; index < samples.length; index += 1) {
      const fade = 1 - index / samples.length;
      samples[index] = (Math.random() * 2 - 1) * fade * fade;
    }

    const noise = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const noiseGain = context.createGain();
    noise.buffer = buffer;
    filter.type = 'lowpass';
    filter.frequency.value = 1400;
    noiseGain.gain.setValueAtTime(0.0001, context.currentTime);
    noiseGain.gain.exponentialRampToValueAtTime(0.055, context.currentTime + 0.004);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + duration);
    noise.connect(filter).connect(noiseGain).connect(context.destination);
    noise.start();
    noise.stop(context.currentTime + duration);

    const tone = context.createOscillator();
    const toneGain = context.createGain();
    tone.type = 'triangle';
    tone.frequency.setValueAtTime(190, context.currentTime);
    tone.frequency.exponentialRampToValueAtTime(115, context.currentTime + 0.055);
    toneGain.gain.setValueAtTime(0.0001, context.currentTime);
    toneGain.gain.exponentialRampToValueAtTime(0.035, context.currentTime + 0.003);
    toneGain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.06);
    tone.connect(toneGain).connect(context.destination);
    tone.start();
    tone.stop(context.currentTime + 0.065);
  } catch (error) {
    // Audio is optional; card play should still work if the browser blocks sound.
  }
}

function App() {
  const lastSoundedCardRef = useRef('');
  const [screen, setScreen] = useState('MENU'), [showStartOverConfirm, setShowStartOverConfirm] = useState(false);
  const [playerCount, setPlayerCount] = useState(4); const [playerName, setPlayerName] = useState('');
  const [trumpMode, setTrumpMode] = useState('KAIPE'); // 'KAIPE' | 'HIDDEN'

  // Persistent multi-round match state
  const [dealer, setDealer] = useState(0);
  const [coatHolder, setCoatHolder] = useState(null); // null | 0 | 1
  const [bavaniyoHolder, setBavaniyoHolder] = useState(null); // null | 0 | 1

  // Round state
  const [hands, setHands] = useState([]);
  const [handCounts, setHandCounts] = useState([]);
  const [turn, setTurn] = useState(0);
  const [currentHath, setCurrentHath] = useState([]);
  const [isCardLanding, setIsCardLanding] = useState(false);
  const [trumpSuit, setTrumpSuit] = useState(null);
  const [hiddenCard, setHiddenCard] = useState(null);
  const [trumpHiderSeat, setTrumpHiderSeat] = useState(null);
  const [awaitingHidePick, setAwaitingHidePick] = useState(false);
  const [awaitingRevealChoice, setAwaitingRevealChoice] = useState(false);
  const [mustPlayTrump, setMustPlayTrump] = useState(false);

  // Scores
  const [teamMindis, setTeamMindis] = useState([0, 0]);
  const [teamHaths, setTeamHaths] = useState([0, 0]);
  const [teamMindiCards, setTeamMindiCards] = useState([[], []]);
  const [playerHaths, setPlayerHaths] = useState([]);
  const [roundSummary, setRoundSummary] = useState(null);
  const [roundTransitionPending, setRoundTransitionPending] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [playMode, setPlayMode] = useState('SOLO');
  const [roomInput, setRoomInput] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const [onlineUid, setOnlineUid] = useState(null);
  const [onlineSeat, setOnlineSeat] = useState(0);
  const [onlinePlayers, setOnlinePlayers] = useState({});
  const [onlineError, setOnlineError] = useState('');
  const [roomIsHost, setRoomIsHost] = useState(false);

  useEffect(() => {
    const lastPlay = currentHath[currentHath.length - 1];
    if (!lastPlay) {
      lastSoundedCardRef.current = '';
      return;
    }

    if (lastSoundedCardRef.current !== lastPlay.card.id) {
      lastSoundedCardRef.current = lastPlay.card.id;
      playCardSound();
    }
  }, [currentHath]);

  useEffect(() => {
    if (!window.mindiAuth) return;
    const unsubscribe = window.mindiAuth.onAuthStateChanged(user => setOnlineUid(user?.uid || null));
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!roomCode || !window.mindiDatabase) return;
    const roomRef = window.mindiDatabase.ref(`rooms/${roomCode}`);
    const room = {};
    const onRoomValue = key => snapshot => {
      room[key] = snapshot.val();
      if (room.status === 'closed') { setOnlineError('This room has closed.'); setRoomCode(''); setScreen('MENU'); return; }
      if (!room.hostUid || !room.players) return;
      const players = room.players || {};
      setOnlinePlayers(players);
      const me = Object.entries(players).find(([, player]) => player.uid === onlineUid);
      if (me) setOnlineSeat(Number(me[1].seat));
      setRoomIsHost(room.hostUid === onlineUid);
      if (room.settings) {
        setPlayerCount(room.settings.playerCount || 4);
        setTrumpMode(room.settings.trumpMode || 'KAIPE');
      }
      if (room.game) {
        const game = room.game;
        setHandCounts(game.handCounts || []);
        if (room.hostUid !== onlineUid) {
          setHands(prev => Array.from({length: room.settings?.playerCount || playerCount}, (_, index) => prev[index] || []));
          setHiddenCard(null);
        }
        setTurn(game.turn ?? 0); setCurrentHath(game.currentHath || []);
        setTrumpSuit(game.trumpSuit || null);
        setTrumpHiderSeat(game.trumpHiderSeat ?? null); setAwaitingHidePick(!!game.awaitingHidePick);
        setAwaitingRevealChoice(!!game.awaitingRevealChoice); setMustPlayTrump(!!game.mustPlayTrump);
        setTeamMindis(game.teamMindis || [0, 0]); setTeamHaths(game.teamHaths || [0, 0]);
        setTeamMindiCards(normalizeTeamMindiCards(game.teamMindiCards));
        setPlayerHaths(game.playerHaths || []); setDealer(game.dealer || 0);
        setCoatHolder(game.coatHolder ?? null); setBavaniyoHolder(game.bavaniyoHolder ?? null);
        setRoundSummary(game.roundSummary || null); setStatusMsg(game.statusMsg || '');
        if (game.screen) setScreen(game.screen);
      }
    };
    const keys = ['hostUid', 'status', 'settings', 'players', 'game'];
    const listeners = keys.map(key => ({ key, callback: onRoomValue(key) }));
    listeners.forEach(({key, callback}) => roomRef.child(key).on('value', callback));
    return () => listeners.forEach(({key, callback}) => roomRef.child(key).off('value', callback));
  }, [roomCode, onlineUid]);

  useEffect(() => {
    if (!roomCode || !onlineUid || !Object.values(onlinePlayers).some(player => player.uid === onlineUid) || !window.mindiDatabase) return;
    const handRef = window.mindiDatabase.ref(`rooms/${roomCode}/privateHands/${onlineSeat}`);
    const onHand = snapshot => {
      const privateHand = snapshot.val() || [];
      setHands(previous => {
        const next = Array.from({length: playerCount}, (_, index) => previous[index] || []);
        next[onlineSeat] = privateHand;
        return JSON.stringify(previous) === JSON.stringify(next) ? previous : next;
      });
    };
    handRef.on('value', onHand);
    return () => handRef.off('value', onHand);
  }, [roomCode, onlineUid, onlineSeat, playerCount, onlinePlayers]);

  useEffect(() => {
    if (!roomCode || !roomIsHost || !window.mindiDatabase) return;
    const privateRef = window.mindiDatabase.ref(`rooms/${roomCode}/privateHands`);
    const onPrivateHands = snapshot => {
      const stored = snapshot.val() || {};
      const nextHands = Array.from({length: playerCount}, (_, index) => stored[index] || []);
      setHands(previous => JSON.stringify(previous) === JSON.stringify(nextHands) ? previous : nextHands);
      if (stored._hidden !== undefined) setHiddenCard(stored._hidden || null);
    };
    privateRef.on('value', onPrivateHands);
    return () => privateRef.off('value', onPrivateHands);
  }, [roomCode, roomIsHost, playerCount]);

  const recordForfeit = (seat) => {
    if (roundSummary) return;
    const losingTeam = seat % 2;
    const winningTeam = 1 - losingTeam;
    const dealingTeam = dealer % 2;
    const nextDealer = dealingTeam !== winningTeam
      ? (dealer + 2) % playerCount
      : (dealer + 1) % playerCount;
    const winningTeamName = winningTeam === 0 ? 'Team A' : 'Team B';

    setAwaitingHidePick(false);
    setAwaitingRevealChoice(false);
    setRoundSummary({
      headline: `${winningTeamName} wins by forfeit`,
      finalMindis: [...teamMindis],
      finalHaths: [...teamHaths],
      nextDealer,
      forfeit: true
    });
    setStatusMsg(`${getPlayerName(seat)} forfeited the round. ${winningTeamName} wins.`);
  };

  const startOver = async () => {
    if (playMode === 'ONLINE' && !roomIsHost) return;
    const confirmationMessage = playMode === 'ONLINE'
      ? 'Start over? This will close the online room and return to the main menu.'
      : 'Start over? This will end the current match and return to the main menu.';
    setShowStartOverConfirm(true); return;

    setIsCardLanding(false);
    setRoundSummary(null);
    setRoundTransitionPending(false);
    setAwaitingHidePick(false);
    setAwaitingRevealChoice(false);
    setMustPlayTrump(false);

    if (playMode === 'ONLINE') await leaveRoom();

    // Reinitialize the app after confirmation so stale round or room state
    // cannot keep the game screen mounted.
    window.location.assign(window.location.pathname);
  };

  const confirmStartOver = async () => { setShowStartOverConfirm(false); setIsCardLanding(false); setRoundSummary(null); setRoundTransitionPending(false); setAwaitingHidePick(false); setAwaitingRevealChoice(false); setMustPlayTrump(false); if (playMode === 'ONLINE') await leaveRoom(); window.location.assign(window.location.pathname); }; const dealNextRound = () => {
    if (roundTransitionPending || !roundSummary) return;
    setRoundTransitionPending(true);
    setTimeout(() => {
      startNewRound(roundSummary.nextDealer);
      setRoundTransitionPending(false);
    }, ROUND_START_DELAY_MS);
  };

  useEffect(() => {
    if (!roomCode || !roomIsHost || !window.mindiDatabase || screen === 'MENU') return;
    const game = {screen, handCounts: hands.map(hand => hand.length), turn, currentHath, trumpSuit, trumpHiderSeat,
      awaitingHidePick, awaitingRevealChoice, mustPlayTrump, teamMindis, teamHaths, teamMindiCards,
      playerHaths, dealer, coatHolder, bavaniyoHolder, roundSummary, statusMsg};
    window.mindiDatabase.ref(`rooms/${roomCode}/game`).set(game);
  }, [roomCode, roomIsHost, screen, hands, turn, currentHath, trumpSuit, hiddenCard,
    trumpHiderSeat, awaitingHidePick, awaitingRevealChoice, mustPlayTrump, teamMindis,
    teamHaths, teamMindiCards, playerHaths, dealer, coatHolder, bavaniyoHolder, roundSummary, statusMsg]);

  useEffect(() => {
    if (!roomCode || !roomIsHost || !window.mindiDatabase) return;
    const privateHands = Object.fromEntries(hands.map((hand, seat) => [seat, hand]));
    privateHands._hidden = hiddenCard || null;
    window.mindiDatabase.ref(`rooms/${roomCode}/privateHands`).set(privateHands);
  }, [roomCode, roomIsHost, hands, hiddenCard]);

  useEffect(() => {
    if (!roomCode || !roomIsHost || !onlineUid || !window.mindiDatabase) return;
    const actionsRef = window.mindiDatabase.ref(`rooms/${roomCode}/actions`);
    const onAction = snapshot => {
      const action = snapshot.val();
      if (!action || action.actorUid === onlineUid) return;
      const player = onlinePlayers[action.actorUid];
      if (!player || (action.kind !== 'FORFEIT' && Number(player.seat) !== turn)) { snapshot.ref.remove(); return; }
      if (action.kind === 'FORFEIT' && !roundSummary) {
        recordForfeit(Number(player.seat));
      } else if (action.kind === 'PLAY_CARD' && action.cardId) {
        const seat = Number(player.seat);
        const hand = hands[seat] || [];
        const card = hand.find(item => item.id === action.cardId);
        const legalCards = mustPlayTrump ? hand.filter(item => item.suit === trumpSuit) : getLegalCards(hand, currentHath);
        if (card && legalCards.some(item => item.id === card.id)) playCardToTable(seat, card);
      } else if (action.kind === 'HIDE_CARD' && awaitingHidePick && Number(player.seat) === trumpHiderSeat) {
        const card = (hands[player.seat] || []).find(item => item.id === action.cardId);
        if (card) handleSelectHiddenTrump(card, player.seat);
      } else if (action.kind === 'REVEAL' && awaitingRevealChoice && trumpMode === 'HIDDEN' && !trumpSuit && Number(player.seat) !== trumpHiderSeat) {
        handleRevealTrump(Number(player.seat));
      } else if (action.kind === 'SKIP_REVEAL' && awaitingRevealChoice) {
        setAwaitingRevealChoice(false); setStatusMsg(`${getPlayerName(player.seat)} skipped revealing Trump.`);
      }
      snapshot.ref.remove();
    };
    actionsRef.on('child_added', onAction);
    return () => actionsRef.off('child_added', onAction);
  }, [roomCode, roomIsHost, onlineUid, onlinePlayers, turn, hands, currentHath, mustPlayTrump, trumpSuit, trumpMode, awaitingRevealChoice, awaitingHidePick, trumpHiderSeat, roundSummary]);

  const sendOnlineAction = (action) => {
    if (!roomCode || roomIsHost || !window.mindiDatabase) return false;
    if (action.kind === 'PLAY_CARD') {
      setIsCardLanding(true);
      setTimeout(() => setIsCardLanding(false), CARD_LANDING_DELAY_MS);
    }
    window.mindiDatabase.ref(`rooms/${roomCode}/actions`).push({ ...action, actorUid: onlineUid });
    return true;
  };

  const connectRoom = async (makeRoom) => {
    setOnlineError('');
    try {
      if (!window.mindiAuth || !window.mindiDatabase) throw new Error('Firebase did not load. Refresh the page and try again.');
      const credential = onlineUid ? {user: {uid: onlineUid}} : await window.mindiAuth.signInAnonymously();
      const uid = credential.user.uid;
      const code = makeRoom ? Math.random().toString(36).slice(2, 7).toUpperCase() : roomInput.trim().toUpperCase();
      if (!code) throw new Error('Enter a room code to join.');
      const roomRef = window.mindiDatabase.ref(`rooms/${code}`);
      if (makeRoom) {
        await roomRef.set({hostUid: uid, status: 'lobby', settings: {playerCount, trumpMode},
          players: {[uid]: {uid, seat: 0, name: playerName.trim().slice(0, 8) || 'Player 1', joinedAt: Date.now()}}});
      } else {
        const [statusSnapshot, settingsSnapshot, playersSnapshot] = await Promise.all([
          roomRef.child('status').get(), roomRef.child('settings').get(), roomRef.child('players').get()
        ]);
        const room = { status: statusSnapshot.val(), settings: settingsSnapshot.val(), players: playersSnapshot.val() };
        if (!room.settings) throw new Error('Room not found. Check the code and try again.');
        if (room.status === 'closed') throw new Error('This room has closed.');
        const players = room.players || {};
        const already = Object.values(players).find(player => player.uid === uid);
        if (!already) {
          const used = Object.values(players).map(player => Number(player.seat));
          const seat = Array.from({length: room.settings?.playerCount || 4}, (_, index) => index).find(index => !used.includes(index));
          if (seat === undefined) throw new Error('This room is full.');
          const name = playerName.trim().slice(0, 8) || `Player ${seat + 1}`;
          await roomRef.child(`players/${uid}`).set({uid, seat, name, joinedAt: Date.now()});
        }
      }
      setPlayMode('ONLINE'); setRoomCode(code); setScreen('LOBBY');
    } catch (error) { setOnlineError(error.message || 'Could not connect to Firebase.'); }
  };

  const leaveRoom = async () => {
    if (!roomCode || !onlineUid || !window.mindiDatabase) return;
    const roomRef = window.mindiDatabase.ref(`rooms/${roomCode}`);
    try {
      if (roomIsHost) await roomRef.child('status').set('closed');
      else await roomRef.child(`players/${onlineUid}`).remove();
    } catch (error) {
      setOnlineError(`Could not leave the room: ${error.message || 'Firebase error'}`);
      return;
    }
    setRoomCode(''); setOnlinePlayers({}); setRoomIsHost(false); setPlayMode('SOLO'); setScreen('MENU');
  };

  const getPlayerName = (seat) => {
    const teamLabel = seat % 2 === 0 ? 'Team A' : 'Team B';
    const onlinePlayer = playMode === 'ONLINE'
      ? Object.values(onlinePlayers).find(player => Number(player.seat) === seat)
      : null;
    const name = onlinePlayer?.name || (seat === 0
      ? playerName.trim() || 'You'
      : `Bot ${seat}`);
    return `${name.slice(0, 8)} (${teamLabel})`;
  };

  const startNewRound = (nextDealer = dealer, count = playerCount, mode = trumpMode) => {
    const deck = createDeck(count);
    const dealtHands = dealCards(deck, count);
    setHands(dealtHands);
    setCurrentHath([]);
    setTrumpSuit(null);
    setHiddenCard(null);
    setTeamMindis([0, 0]);
    setTeamHaths([0, 0]);
    setTeamMindiCards([[], []]);
    setPlayerHaths(Array(count).fill(0));
    setRoundSummary(null);
    setRoundTransitionPending(false);
    setAwaitingRevealChoice(false);
    setMustPlayTrump(false);

    const hider = (nextDealer + 1) % count;
    const starter = (nextDealer + 2) % count;
    setTrumpHiderSeat(hider);

    if (mode === 'HIDDEN') {
      if (hider === 0) {
        setAwaitingHidePick(true);
        setTurn(0);
        setStatusMsg('You sit next to the dealer! Tap 1 card from your hand to hide as Trump.');
      } else if (playMode === 'ONLINE' && Object.values(onlinePlayers).some(player => Number(player.seat) === hider)) {
        setAwaitingHidePick(true);
        setTurn(hider);
        setStatusMsg(`${getPlayerName(hider)} must hide one card as Trump.`);
      } else {
        // Bot hides a card from its longest/strongest suit
        const botHand = dealtHands[hider];
        const pick = botHand[botHand.length - 1];
        const updatedHands = dealtHands.map((h, idx) =>
          idx === hider ? h.filter(c => c.id !== pick.id) : h
        );
        setHands(updatedHands);
        setHiddenCard(pick);
        setAwaitingHidePick(false);
        setTurn(starter);
        setStatusMsg(`${getPlayerName(hider)} hid the Trump card. ${getPlayerName(starter)} starts the Hath.`);
      }
    } else {
      setAwaitingHidePick(false);
      setTurn(starter);
      setStatusMsg(`Cut Trump: ${getPlayerName(starter)} leads the first Hath.`);
    }
    setScreen('PLAY');
  };

  const handleSelectHiddenTrump = (card, seat = (playMode === 'ONLINE' ? onlineSeat : 0)) => {
    const updatedHands = hands.map((h, idx) =>
      idx === seat ? h.filter(c => c.id !== card.id) : h
    );
    setHands(updatedHands);
    setHiddenCard(card);
    setAwaitingHidePick(false);
    const starter = (dealer + 2) % playerCount;
    setTurn(starter);
    setStatusMsg(`You hid ${card.label}${card.symbol} as Trump! ${getPlayerName(starter)} leads.`);
  };

  const playCardToTable = (seat, card, baseHands = hands) => {
    if (isCardLanding) return;
    let activeTrump = trumpSuit;

    // Cut Trump: first off-suit sets trump immediately
    if (trumpMode === 'KAIPE' && !activeTrump && currentHath.length > 0) {
      const ledSuit = currentHath[0].card.suit;
      if (card.suit !== ledSuit) {
        activeTrump = card.suit;
        setTrumpSuit(activeTrump);
        setStatusMsg(`Cut Trump! ${getPlayerName(seat)} set Trump to ${card.symbol}!`);
      }
    }

    const updatedHands = baseHands.map((h, idx) =>
      idx === seat ? h.filter(c => c.id !== card.id) : h
    );
    const nextHath = [...currentHath, { seat, card }];

    setHands(updatedHands);
    setCurrentHath(nextHath);
    setIsCardLanding(true);
    setAwaitingRevealChoice(false);
    setMustPlayTrump(false);

    if (nextHath.length === playerCount) {
      // Let the final card land before collecting the Hath.
      setTimeout(() => {
        setIsCardLanding(false);
        resolveCompletedHath(nextHath, updatedHands, activeTrump);
      }, HATH_COLLECTION_DELAY_MS);
    } else {
      const nextSeat = (seat + 1) % playerCount;
      // A short landing beat keeps the card placement readable without slowing play.
      setTimeout(() => {
        setTurn(nextSeat);
        setIsCardLanding(false);
      }, CARD_LANDING_DELAY_MS);
    }
  };

  const resolveCompletedHath = (completedHath, updatedHands, activeTrump) => {
    const winnerPlay = getProvisionalHathWinner(completedHath, activeTrump);
    const winnerSeat = winnerPlay.seat;
    const winningTeam = winnerSeat % 2;

    const mindisEarned = completedHath.filter(p => p.card.isMindi).length
    const nextTeamMindis = [...teamMindis];
    nextTeamMindis[winningTeam] += mindisEarned;

    const nextTeamHaths = [...teamHaths];
    nextTeamHaths[winningTeam] += 1;

    const nextTeamMindiCards = teamMindiCards.map(cards => [...cards]);
    nextTeamMindiCards[winningTeam].push(...completedHath
      .filter(({ card }) => card.isMindi)
      .map(({ card }) => ({ id: card.id, suit: card.suit })));

    const nextPlayerHaths = [...playerHaths];
    nextPlayerHaths[winnerSeat] += 1;

    setTeamMindis(nextTeamMindis);
    setTeamHaths(nextTeamHaths);
    setTeamMindiCards(nextTeamMindiCards);
    setPlayerHaths(nextPlayerHaths);
    setCurrentHath([]);

    // Check if round is finished (no cards left in hands, ignoring 1 Hidden Trump if unrevealed)
    const cardsRemaining = updatedHands.reduce((sum, h) => sum + h.length, 0);
    if (cardsRemaining === 0) {
      finishRound(nextTeamMindis, nextTeamHaths);
    } else {
      setTurn(winnerSeat);
      setStatusMsg(`${getPlayerName(winnerSeat)} won the Hath${mindisEarned > 0 ? ` (+${mindisEarned} Mindi!)` : ''} and leads next.`);
    }
  };

  const finishRound = (finalMindis, finalHaths) => {
    const totalMindis = playerCount > 6 ? 8 : 4;
    const totalHaths = finalHaths[0] + finalHaths[1];

    let roundWinnerTeam = 0;
    let headline = '';
    let nextCoat = coatHolder;
    let nextBavaniyo = bavaniyoHolder;

    // Check if either team achieved Bavaniyo (all Haths)
    const team0Bavaniyo = finalHaths[0] === totalHaths;
    const team1Bavaniyo = finalHaths[1] === totalHaths;

    if (bavaniyoHolder !== null) {
      const defendingTeam = 1 - bavaniyoHolder;
      if ((defendingTeam === 0 && team0Bavaniyo) || (defendingTeam === 1 && team1Bavaniyo)) {
        roundWinnerTeam = defendingTeam;
        nextBavaniyo = null;
        headline = `Team ${defendingTeam === 0 ? 'A' : 'B'} broke the Bavaniyo with a full sweep!`;
      } else {
        roundWinnerTeam = bavaniyoHolder;
        headline = `Bavaniyo Hold! Team ${defendingTeam === 0 ? 'A' : 'B'} failed to sweep all Haths and must deal again.`;
      }
    } else if (team0Bavaniyo || team1Bavaniyo) {
      roundWinnerTeam = team0Bavaniyo ? 0 : 1;
      nextBavaniyo = roundWinnerTeam;
      nextCoat = null;
      headline = `BAVANIYO! Team ${roundWinnerTeam === 0 ? 'A' : 'B'} swept ALL Haths and ALL 10s!`;
    } else if (coatHolder !== null) {
      const defendingTeam = 1 - coatHolder;
      if (finalMindis[defendingTeam] >= 1) {
        roundWinnerTeam = defendingTeam;
        if (finalMindis[defendingTeam] === totalMindis) {
          nextCoat = null;
          headline = `Coat Broken! Team ${defendingTeam === 0 ? 'A' : 'B'} swept all ${totalMindis} Mindis!`;
        } else {
          headline = `Team ${defendingTeam === 0 ? 'A' : 'B'} won the round with ${finalMindis[defendingTeam]} Mindi(s), but Coat penalty stays active!`;
        }
      } else {
        roundWinnerTeam = coatHolder;
        headline = `Team ${coatHolder === 0 ? 'A' : 'B'} coated them again!`;
      }
    } else {
      // Normal State
      if (finalMindis[0] === totalMindis || finalMindis[1] === totalMindis) {
        roundWinnerTeam = finalMindis[0] === totalMindis ? 0 : 1;
        nextCoat = roundWinnerTeam;
        headline = `MINDI COAT! Team ${roundWinnerTeam === 0 ? 'A' : 'B'} captured all ${totalMindis} Mindis!`;
      } else if (finalMindis[0] !== finalMindis[1]) {
        roundWinnerTeam = finalMindis[0] > finalMindis[1] ? 0 : 1;
        headline = `Team ${roundWinnerTeam === 0 ? 'A' : 'B'} won with ${finalMindis[roundWinnerTeam]} Mindis!`;
      } else {
        roundWinnerTeam = finalHaths[0] >= finalHaths[1] ? 0 : 1;
        headline = `Mindis tied! Team ${roundWinnerTeam === 0 ? 'A' : 'B'} won on Haths (${finalHaths[roundWinnerTeam]} vs ${finalHaths[1 - roundWinnerTeam]}).`;
      }
    }

    // Loser Deals + Same-Team Rotation
    const dealingTeam = dealer % 2;
    let nextDealer = dealer;
    if (dealingTeam !== roundWinnerTeam) {
      // Dealing team lost -> rotates to next teammate on same team (+2)
      nextDealer = (dealer + 2) % playerCount;
    } else {
      // Dealing team won -> passes deal to losing team (+1)
      nextDealer = (dealer + 1) % playerCount;
    }

    setCoatHolder(nextCoat);
    setBavaniyoHolder(nextBavaniyo);
    setDealer(nextDealer);
    setRoundSummary({
      headline,
      finalMindis,
      finalHaths,
      nextDealer
    });
  };

  // Handle Bot turns & Human Hidden Trump prompt
  useEffect(() => {
    if (screen !== 'PLAY' || roundSummary || awaitingHidePick || isCardLanding) return;
    if (currentHath.length === playerCount) return;

    const currentHand = hands[turn] || [];
    if (currentHand.length === 0) {
      // The Hidden Trump is the hider's final card if nobody revealed it earlier.
      // Return it before the last Hath so every player can complete the trick.
      if (trumpMode === 'HIDDEN' && !trumpSuit && hiddenCard && turn === trumpHiderSeat) {
        setHands(prev => prev.map((h, idx) =>
          idx === trumpHiderSeat ? [...h, hiddenCard] : h
        ));
        setTrumpSuit(hiddenCard.suit);
        setStatusMsg(`Final Hath: hidden Trump is revealed automatically (${hiddenCard.symbol}).`);
      }
      return;
    }

    const ledSuit = currentHath.length > 0 ? currentHath[0].card.suit : null;
    const isShortSuited = ledSuit && !currentHand.some(c => c.suit === ledSuit);
    const canAskReveal =
      trumpMode === 'HIDDEN' &&
      !trumpSuit &&
      isShortSuited &&
      turn !== trumpHiderSeat;

    const occupiedSeat = playMode === 'ONLINE' && Object.values(onlinePlayers).some(player => Number(player.seat) === turn);
    const localTurn = playMode === 'SOLO' ? turn === 0 : occupiedSeat;
    if (localTurn) {
      if (playMode === 'ONLINE' && roomIsHost && turn !== 0) return;
      if (canAskReveal && !awaitingRevealChoice) {
        setAwaitingRevealChoice(true);
        setStatusMsg('You have no cards of the led suit! Reveal the hidden Trump or skip?');
      }
      return;
    }

    // Bot turn
    const timer = setTimeout(() => {
      let activeTrump = trumpSuit;
      let botHands = hands;
      if (canAskReveal) {
        // Bot reveals hidden trump
        activeTrump = hiddenCard.suit;
        setTrumpSuit(activeTrump);
        // Return Hidden Trump to hider's hand
        botHands = hands.map((h, idx) =>
          idx === trumpHiderSeat ? [...h, hiddenCard] : h
        );
        setHands(botHands);
        setStatusMsg(`${getPlayerName(turn)} revealed Trump: ${hiddenCard.symbol}!`);
      }
      const latestHand = botHands[turn];
      const trumpCards = canAskReveal ? latestHand.filter(c => c.suit === activeTrump) : [];
      const botPick = trumpCards.length
        ? chooseBotCard(trumpCards, currentHath, activeTrump, playerCount)
        : chooseBotCard(latestHand, currentHath, activeTrump, playerCount);
      playCardToTable(turn, botPick, botHands);
    }, BOT_TURN_DELAY_MS);

    return () => clearTimeout(timer);
  }, [turn, screen, currentHath, hands, trumpSuit, hiddenCard, trumpMode, trumpHiderSeat, playerCount, awaitingHidePick, roundSummary, playMode, onlinePlayers, roomIsHost, isCardLanding]);

  const handleRevealTrump = (seat = (playMode === 'ONLINE' ? onlineSeat : 0)) => {
    setTrumpSuit(hiddenCard.suit);
    setHands(prev =>
      prev.map((h, idx) => (idx === trumpHiderSeat ? [...h, hiddenCard] : h))
    );
    setMustPlayTrump((hands[seat] || []).some(card => card.suit === hiddenCard.suit));
    setAwaitingRevealChoice(false);
    setStatusMsg(`Hidden Trump revealed: ${hiddenCard.label}${hiddenCard.symbol}! Play a card.`);
  };

  const provisionalWinner = getProvisionalHathWinner(currentHath, trumpSuit);
  const humanSeat = playMode === 'ONLINE' ? onlineSeat : 0;
  const humanHand = hands[humanSeat] || [];
  const legalHumanCards = awaitingHidePick
    ? humanHand
    : mustPlayTrump
    ? humanHand.filter(card => card.suit === trumpSuit)
    : getLegalCards(humanHand, currentHath);
  const trumpObj = GAME_SUITS.find(s => s.id === trumpSuit);
  const getSeatPosition = (seat) => {
    const seatOffset = (seat - humanSeat + playerCount) % playerCount;
    const angle = Math.PI / 2 + (seatOffset * 2 * Math.PI) / playerCount;
    return {
      left: `${50 + 40 * Math.cos(angle)}%`,
      top: `${50 + 42 * Math.sin(angle)}%`
    };
  };
  const getTrickCardPosition = (seat) => {
    const seatOffset = (seat - humanSeat + playerCount) % playerCount;
    const angle = Math.PI / 2 + (seatOffset * 2 * Math.PI) / playerCount;
    return {
      left: `${50 + 34 * Math.cos(angle)}%`,
      top: `${50 + 34 * Math.sin(angle)}%`
    };
  };
  const tableShape = playerCount === 6
    ? [[25, 0], [75, 0], [100, 50], [75, 100], [25, 100], [0, 50]]
    : playerCount === 8
    ? [[30, 0], [70, 0], [100, 25], [100, 75], [70, 100], [30, 100], [0, 75], [0, 25]]
    : null;

  if (screen === 'LOBBY') {
    const roomPlayers = Object.values(onlinePlayers).sort((a, b) => Number(a.seat) - Number(b.seat));
    return <div className="max-w-md mx-auto p-6 min-h-screen flex flex-col justify-center gap-4">
      <div className="bg-emerald-900 border border-emerald-700 rounded-2xl p-5 space-y-4 text-center">
        <h1 className="text-3xl font-extrabold text-amber-300">Online room</h1>
        <p className="text-emerald-200">Share this code with the other players:</p>
        <div className="text-4xl font-black tracking-[0.25em] text-white">{roomCode}</div>
        <div className="text-left space-y-2">{Array.from({length: playerCount}, (_, seat) => {
          const player = roomPlayers.find(item => Number(item.seat) === seat);
          return <div key={seat} className="rounded-lg bg-emerald-950 p-2">Seat {seat + 1}: {player ? `${player.name}${player.uid === onlineUid ? ' (you)' : ''}` : 'Waiting...'}</div>;
        })}</div>
        {roomIsHost ? <button disabled={roomPlayers.length !== playerCount} onClick={() => {
          window.mindiDatabase.ref(`rooms/${roomCode}/status`).set('playing');
          setDealer(0); setCoatHolder(null); setBavaniyoHolder(null); startNewRound(0, playerCount, trumpMode);
        }} className="w-full rounded-xl bg-amber-400 p-3 font-bold text-slate-950 disabled:opacity-40">Start with all seats filled</button>
          : <p className="text-sm text-emerald-300">Waiting for the room host to start.</p>}
        <button onClick={leaveRoom} className="text-sm underline">Leave room</button>
      </div>
    </div>;
  }

  if (screen === 'RULES') {
    return (
      <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col gap-4 px-4 py-6 text-emerald-50">
        <header className="flex items-center justify-between gap-3">
          <h1 className="text-3xl font-extrabold text-amber-300">How to play</h1>
          <button onClick={() => setScreen('MENU')} className="rounded-lg bg-amber-400 px-4 py-2 font-bold text-slate-950">Back to menu</button>
        </header>
        <div className="space-y-4 rounded-2xl border border-emerald-700 bg-emerald-900/80 p-4 text-sm leading-relaxed shadow-xl sm:p-6">
          <section><h2 className="mb-1 text-lg font-bold text-amber-300">Players and teams</h2><p>Play with 4, 6, or 8 players. Seats alternate between Team A (even seats) and Team B (odd seats). P means partner (your teammate on the same team); H shows the number of Haths won by that player. In solo play, bots fill the other seats.</p></section>
          <section><h2 className="mb-1 text-lg font-bold text-amber-300">Cards and dealing</h2><p>Use one 52-card deck for 4 or 6 players and two decks for 8 players. For 6 players, remove four 2s so everyone gets 8 cards. Deal all cards evenly.</p></section>
          <section><h2 className="mb-1 text-lg font-bold text-amber-300">Winning a Hath</h2><p>Each player plays one card per Hath. Follow the suit led when you can. The highest trump wins; if no trump is played, the highest card of the suit led wins. The winner takes the Hath for their team and leads the next one. With two decks, when the highest winning card is duplicated, the second identical card played wins.</p></section>
          <section><h2 className="mb-1 text-lg font-bold text-amber-300">Trump options</h2><p><b>Cut Trump:</b> No trump starts the round. The first player unable to follow suit sets trump by playing a different suit.</p><p className="mt-2"><b>Hide Trump:</b> The player after the dealer hides one card. When short-suited, another player may reveal it; that player must play trump if they have one. The player who hid it cannot reveal it.</p></section>
          <section><h2 className="mb-1 text-lg font-bold text-amber-300">Mindis, Mindi Coat, and Bavaniyo</h2><p>Every 10 is a Mindi. Normally, the team with more 10s wins; if tied, the team that won more Haths wins. Collecting every 10 without winning every Hath earns Mindi Coat. Sweeping every Hath earns Bavaniyo.</p><p className="mt-2">While Coat is active, the other team wins a round by taking at least one 10; Coat clears only when they take every 10 in one round. While Bavaniyo is active, the other team must sweep every Hath in one round to break it.</p></section>
          <section><h2 className="mb-1 text-lg font-bold text-amber-300">Who deals next?</h2><p>The dealer for round one is seat 0. If the dealing team loses, the deal moves to their next teammate. If they win, it passes to the losing team.</p></section>
          <section><h2 className="mb-1 text-lg font-bold text-amber-300">Round start and scoreboard</h2><p>In Hide Trump, the player after the dealer hides a card. The player two seats after the dealer leads. The scoreboard tracks each team’s 10s and Haths, plus each player’s Hath wins.</p></section>
          <a className="inline-block pt-1 font-semibold text-amber-300 underline" href="https://github.com/ddhairya/mindikot/blob/main/GAME_RULES.md" target="_blank" rel="noreferrer">Read the complete rules</a>
        </div>
      </main>
    );
  }

  if (screen === 'MENU') {
    return (
      <div className="max-w-md mx-auto p-6 flex flex-col justify-center min-h-screen gap-6">
        <div className="text-center">
          <h1 className="text-4xl font-extrabold text-amber-400 tracking-tight">{'Mindi \u0A95\u0ACB\u0A9F'}</h1>
        </div>

        <div className="bg-emerald-900/80 border border-emerald-700 rounded-2xl p-5 space-y-5 shadow-xl">
          <button onClick={() => setScreen('RULES')} className="w-full rounded-xl border border-amber-300 bg-emerald-950 py-2.5 font-extrabold text-amber-300 hover:bg-emerald-800">Rules</button>
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => setPlayMode('SOLO')} className={`p-2 rounded-lg font-bold ${playMode === 'SOLO' ? 'bg-amber-400 text-slate-950' : 'bg-emerald-950 text-white'}`}>Solo vs bots</button>
            <button onClick={() => setPlayMode('ONLINE')} className={`p-2 rounded-lg font-bold ${playMode === 'ONLINE' ? 'bg-amber-400 text-slate-950' : 'bg-emerald-950 text-white'}`}>Online room</button>
          </div>
          <div>
            <label className="block text-xs uppercase tracking-wider text-emerald-300 mb-2 font-bold">
              Your name
            </label>
            <input aria-label="Your name" value={playerName} onChange={event => setPlayerName(event.target.value.slice(0, 8))} placeholder="Enter your name" maxLength={8} className="mb-2 w-full rounded-lg border border-emerald-700 bg-emerald-950 px-3 py-2 text-sm text-white placeholder:text-emerald-500 focus:border-amber-400 focus:outline-none" />
            <p className="mb-2 text-xs text-emerald-300">In solo mode, the remaining seats are filled by bots.</p>
            <div className="grid grid-cols-3 gap-2">
              {[4, 6, 8].map(num => (
                <button
                  key={num}
                  onClick={() => setPlayerCount(num)}
                  className={`py-2.5 rounded-xl font-bold border transition ${
                    playerCount === num
                      ? 'bg-amber-400 text-slate-950 border-amber-300'
                      : 'bg-emerald-950/60 border-emerald-700 text-emerald-100'
                  }`}
                >
                  {num} Players
                </button>
              ))}
            </div>
            <p className="text-xs text-emerald-300 mt-1.5">
              {playerCount === 6 && 'Removes four 2s for equal 8-card deal.'}
              {playerCount === 8 && 'Uses 2 decks (104 cards); 2nd identical card wins.'}
              {playerCount === 4 && 'Standard 52-card deck (13 cards each).'}
            </p>
          </div>

          <div>
            <label className="block text-xs uppercase tracking-wider text-emerald-300 mb-2 font-bold">
              Trump (Hukum) Mode
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => setTrumpMode('KAIPE')}
                className={`p-3 rounded-xl text-left border transition ${
                  trumpMode === 'KAIPE'
                    ? 'bg-amber-400 text-slate-950 border-amber-300'
                    : 'bg-emerald-950/60 border-emerald-700 text-emerald-100'
                }`}
              >
                <div className="font-bold">Cut Trump</div>
                <div className="text-xs opacity-80">First off-suit played sets Trump</div>
              </button>
              <button
                onClick={() => setTrumpMode('HIDDEN')}
                className={`p-3 rounded-xl text-left border transition ${
                  trumpMode === 'HIDDEN'
                    ? 'bg-amber-400 text-slate-950 border-amber-300'
                    : 'bg-emerald-950/60 border-emerald-700 text-emerald-100'
                }`}
              >
                <div className="font-bold">Hide Trump</div>
                <div className="text-xs opacity-80">Next to dealer hides Trump</div>
              </button>
            </div>
          </div>

          {playMode === 'ONLINE' ? <div className="space-y-2">
            <button onClick={() => connectRoom(true)} className="w-full py-3 bg-amber-400 text-slate-950 font-extrabold rounded-xl">Create online room</button>
            <div className="flex gap-2"><input value={roomInput} onChange={event => setRoomInput(event.target.value.toUpperCase())} placeholder="Room code" className="min-w-0 flex-1 rounded-lg bg-emerald-950 px-3 py-2" /><button onClick={() => connectRoom(false)} className="rounded-lg bg-emerald-700 px-4 font-bold">Join</button></div>
            {onlineError && <p role="alert" className="text-sm text-rose-300">{onlineError}</p>}
            {!onlineUid && <p className="text-xs text-emerald-300">Connecting to Firebase sign-in…</p>}
          </div> : <button
            onClick={() => {
              setDealer(0);
              setCoatHolder(null);
              setBavaniyoHolder(null);
              startNewRound(0, playerCount, trumpMode);
            }}
            className="w-full py-3.5 bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold rounded-xl text-lg shadow-lg transition"
          >
            Start Match
          </button>}
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-2xl mx-auto px-2 py-3 sm:px-4 sm:py-4 flex flex-col min-h-screen gap-2 sm:gap-3">
      {/* Top Live Scoreboard & Match Status */}
      <div className="bg-emerald-900/90 border border-emerald-700 rounded-2xl p-3 shadow-lg space-y-2">
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1 text-[9px] sm:text-sm">
          <div className="min-w-0 bg-emerald-950/80 px-1.5 py-1.5 sm:px-3 rounded-lg border border-emerald-700 text-center">
            <span className="font-bold text-amber-300">Team A (You):</span>{' '}
            <span className="font-extrabold">{teamMindis[0]}</span> Mindis |{' '}
            <span className="font-extrabold text-emerald-300">{teamHaths[0]}</span> Haths
            <div className="mt-1 flex min-h-4 flex-wrap justify-center gap-x-2 text-xs font-semibold sm:text-sm" aria-label="Team A collected 10s">
              {teamMindiCards[0].length === 0 ? <span className="text-emerald-400">No 10s yet</span> : teamMindiCards[0].map((card, index) => {
                const suit = GAME_SUITS.find(item => item.id === card.suit);
                return <span key={`${card.id}-${index}`} className={suit?.color === 'text-red-600' ? 'text-red-400' : 'text-white'}>10{suit?.symbol}</span>;
              })}
            </div>
          </div>

          <div className="bg-emerald-950/80 px-2 py-1.5 sm:px-3 rounded-lg border border-emerald-700 text-center">
            <div className="text-[10px] uppercase text-emerald-400">Trump</div>
            <div className="font-extrabold text-base">
              {trumpObj ? (
                <span className={trumpObj.color === 'text-red-600' ? 'text-red-400' : 'text-white'}>
                  {trumpObj.symbol} {trumpObj.id}
                </span>
              ) : (
                <span className="text-amber-300 text-xs">
                  {trumpMode === 'HIDDEN' ? 'Hidden' : 'Unset'}
                </span>
              )}
            </div>
          </div>

          <div className="min-w-0 bg-emerald-950/80 px-1.5 py-1.5 sm:px-3 rounded-lg border border-emerald-700 text-center">
            <span className="font-bold text-sky-300">Team B:</span>{' '}
            <span className="font-extrabold">{teamMindis[1]}</span> Mindis |{' '}
            <span className="font-extrabold text-emerald-300">{teamHaths[1]}</span> Haths
            <div className="mt-1 flex min-h-4 flex-wrap justify-center gap-x-2 text-xs font-semibold sm:text-sm" aria-label="Team B collected 10s">
              {teamMindiCards[1].length === 0 ? <span className="text-emerald-400">No 10s yet</span> : teamMindiCards[1].map((card, index) => {
                const suit = GAME_SUITS.find(item => item.id === card.suit);
                return <span key={`${card.id}-${index}`} className={suit?.color === 'text-red-600' ? 'text-red-400' : 'text-white'}>10{suit?.symbol}</span>;
              })}
            </div>
          </div>
        </div>

        {/* Active Coat / Bavaniyo Banner */}
        {(coatHolder !== null || bavaniyoHolder !== null) && (
          <div className="bg-amber-500/20 border border-amber-400 text-amber-200 text-xs font-bold px-3 py-1 rounded-lg text-center">
            {bavaniyoHolder !== null
              ? `BAVANIYO ACTIVE: Held by Team ${bavaniyoHolder === 0 ? 'A' : 'B'}`
              : `MINDI COAT ACTIVE: Held by Team ${coatHolder === 0 ? 'A' : 'B'}`}
          </div>
        )}
      </div>

      {/* Seats arranged around a player-count table */}
      <div className="relative mx-auto w-full h-[min(84vw,330px)] min-h-[280px] sm:h-[390px]">
        {tableShape ? (
          <>
            <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-x-[16%] top-[17%] h-[66%] w-[68%] overflow-visible" style={{ filter: 'drop-shadow(0 0 16px rgba(16,185,129,0.12))' }}>
              <path d={roundedPolygonPath(tableShape)} fill="#10b981" fillOpacity=".6" />
            </svg>
            <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-x-[16.5%] top-[18.5%] h-[63%] w-[67%]">
              <path d={roundedPolygonPath(insetPolygon(tableShape))} fill="#022c22" fillOpacity=".9" />
            </svg>
          </>
        ) : (
          <>
            <div className="absolute inset-x-[16%] top-[17%] bottom-[17%] rounded-[2rem] bg-emerald-500/60 shadow-[0_0_30px_rgba(16,185,129,0.12)]" />
            <div className="absolute inset-x-[16.5%] top-[18.5%] bottom-[18.5%] rounded-[1.8rem] bg-emerald-950/90" />
          </>
        )}
        <div className="absolute left-1/2 top-1/2 h-[min(64vw,220px)] w-[min(64vw,220px)] -translate-x-1/2 -translate-y-1/2 sm:h-[250px] sm:w-[250px]">
          {currentHath.length === 0 ? (
            <div className="absolute inset-0 flex items-center justify-center px-2 text-center text-xs sm:text-sm text-emerald-300">Waiting for {getPlayerName(turn)} to lead</div>
          ) : currentHath.map(play => {
            const position = getTrickCardPosition(play.seat);
            return (
                            <div key={play.card.id} className="card-land absolute z-[1] h-0 w-16" style={{ left: position.left, top: position.top, '--card-land-duration': `${CARD_LANDING_DELAY_MS}ms` }}><div className="absolute left-0 top-0 flex w-16 -translate-x-1/2 -translate-y-1/2 justify-center"><CardView card={play.card} disabled small isWinning={provisionalWinner?.seat === play.seat && provisionalWinner?.card.id === play.card.id} /></div><span className="absolute left-0 top-[2.25rem] w-16 truncate text-center text-[9px] font-bold text-emerald-100">{getPlayerName(play.seat).split(' (')[0]}</span></div>

            );
          })}
        </div>
        <div className="absolute inset-0">
          {Array.from({ length: playerCount }).map((_, seat) => {
            if (seat === humanSeat) return null;
            const position = getSeatPosition(seat);
            const isHoldingHath = provisionalWinner?.seat === seat;
            return (
              <div key={seat} className={`absolute z-10 inline-flex w-fit min-w-[3.25rem] max-w-[7.25rem] -translate-x-1/2 -translate-y-1/2 flex-col items-center rounded-xl border px-1.5 py-1 text-center text-[8px] shadow-lg transition sm:max-w-32 sm:px-2 sm:py-1.5 sm:text-[10px] ${isHoldingHath ? 'border-amber-200 bg-amber-400/45 ring-2 ring-amber-300 shadow-[0_0_16px_rgba(251,191,36,0.45)]' : turn === seat ? 'border-emerald-300 bg-emerald-700/95' : 'border-emerald-700 bg-emerald-900/95'}`} style={{ left: position.left, top: position.top }}>
                <div className="flex flex-wrap items-center justify-center gap-0.5 text-center font-bold">
                  <span className="max-w-full break-words">{getPlayerName(seat).split(' (')[0]}</span>
                  {seat % 2 === humanSeat % 2 && <span className="rounded bg-sky-300 px-0.5 text-[7px] font-extrabold text-slate-950 sm:text-[8px]">P</span>}
                  {turn === seat && <span className="rounded bg-amber-300 px-0.5 text-[7px] font-extrabold text-slate-950 sm:text-[8px]">TURN</span>}
                  {dealer === seat && <span className="rounded bg-amber-400 px-0.5 text-[8px] font-extrabold text-slate-950 sm:text-[9px]">D</span>}
                </div>
                <div className="mt-1 text-emerald-100"><span>H: <b className="text-white">{playerHaths[seat] || 0}</b></span></div>
                
              </div>
            );
          })}
        </div>

        {awaitingRevealChoice && (
          <div className="absolute inset-x-4 bottom-2 z-20 flex flex-wrap justify-center gap-2 rounded-xl border border-amber-400 bg-slate-900/95 p-2">
            <button onClick={() => playMode === 'ONLINE' && !roomIsHost ? sendOnlineAction({kind: 'REVEAL'}) : handleRevealTrump(humanSeat)} className="rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-bold text-slate-950">Reveal Hidden Trump</button>
            <button onClick={() => { if (playMode === 'ONLINE' && !roomIsHost) { sendOnlineAction({kind: 'SKIP_REVEAL'}); return; } setAwaitingRevealChoice(false); setStatusMsg('Skipped reveal. Play any off-suit card.'); }} className="rounded-lg bg-slate-700 px-3 py-1.5 text-xs font-bold text-white">Skip & Play Off-Suit</button>
          </div>
        )}
      </div>

      {showStartOverConfirm && <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm" onClick={event => { if (event.target === event.currentTarget) setShowStartOverConfirm(false); }}><div role="dialog" aria-modal="true" aria-labelledby="start-over-title" className="w-full max-w-sm rounded-2xl border border-emerald-500 bg-emerald-950 p-5 text-center shadow-2xl"><div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-amber-400/15 text-2xl text-amber-300">↻</div><h2 id="start-over-title" className="text-lg font-extrabold text-white">Start over?</h2><p className="mt-2 text-sm leading-relaxed text-emerald-100">{playMode === 'ONLINE' ? 'This will close the online room and return you to the main menu.' : 'This will end the current match and return you to the main menu.'}</p><div className="mt-5 flex justify-center gap-3"><button onClick={() => setShowStartOverConfirm(false)} className="rounded-xl border border-emerald-600 px-4 py-2 text-sm font-bold text-emerald-100 transition hover:bg-emerald-900">Cancel</button><button onClick={confirmStartOver} className="rounded-xl bg-rose-500 px-4 py-2 text-sm font-extrabold text-white transition hover:bg-rose-400">Start Over</button></div></div></div>} {/* Status Bar */}
      <div className="text-center text-xs sm:text-sm font-medium text-amber-200 bg-emerald-900/80 py-1.5 px-3 rounded-xl">
        {statusMsg}
      </div>

      {/* Human Player Hand */}
      <div className="bg-emerald-900/80 border border-emerald-700 rounded-2xl p-3">
        <div className="flex justify-between items-center mb-2 text-xs text-emerald-300">
          <span className="min-w-0 font-bold"><span className="text-white">{getPlayerName(humanSeat).split(' (')[0]}</span><span className="ml-1 rounded bg-amber-400 px-1 text-[9px] font-extrabold text-slate-950">YOU</span>{turn === humanSeat && <span className="ml-1 rounded bg-amber-300 px-1 text-[9px] font-extrabold text-slate-950">YOUR TURN</span>} <span className="ml-1">H: {playerHaths[humanSeat] || 0}</span></span>
          <button
            onClick={startOver}
            disabled={playMode === 'ONLINE' && !roomIsHost}
            className="underline hover:text-white disabled:opacity-50 disabled:cursor-not-allowed"
            title={playMode === 'ONLINE' && !roomIsHost ? 'Only the host can restart the match.' : 'Restart the match with the same mode and settings.'}
          >Start Over</button>
        </div>
        <div className="flex flex-col items-center gap-2.5 px-1 pb-1">
          {[humanHand.slice(0, Math.ceil(humanHand.length / 2)), humanHand.slice(Math.ceil(humanHand.length / 2))].map((row, rowIndex) => row.length > 0 && (
            <div key={rowIndex} className="flex justify-center gap-2.5">
              {row.map(card => {
            const isLegal = legalHumanCards.some(c => c.id === card.id);
            const canClick =
              !isCardLanding &&
              ((awaitingHidePick && (playMode === 'SOLO' ? turn === 0 : turn === humanSeat)) ||
                (turn === humanSeat && !awaitingRevealChoice && currentHath.length < playerCount)) &&
              isLegal;

            return (
              <CardView
                key={card.id}
                card={card}
                disabled={!canClick}
                  compact
                onClick={() => {
                  if (awaitingHidePick) {
                    if (playMode === 'ONLINE' && !roomIsHost) sendOnlineAction({kind: 'HIDE_CARD', cardId: card.id});
                    else handleSelectHiddenTrump(card, humanSeat);
                  } else if (playMode === 'ONLINE' && !roomIsHost) sendOnlineAction({kind: 'PLAY_CARD', cardId: card.id});
                  else playCardToTable(humanSeat, card);
                }}
              />
            );
              })}
            </div>
          ))}
        </div>
      </div>

      {/* Round Summary Modal */}
      {roundSummary && (
        <div className="fixed inset-0 bg-black/75 flex items-center justify-center p-4 z-50">
          <div className="bg-emerald-900 border-2 border-amber-400 rounded-2xl p-6 max-w-sm w-full text-center space-y-4 shadow-2xl">
            <h2 className="text-xl font-extrabold text-amber-300">{roundSummary.headline}</h2>
            <div className="bg-emerald-950/80 rounded-xl p-3 text-sm space-y-1">
              <div>Team A: <strong>{roundSummary.finalMindis[0]}</strong> Mindis | <strong>{roundSummary.finalHaths[0]}</strong> Haths</div>
              <div>Team B: <strong>{roundSummary.finalMindis[1]}</strong> Mindis | <strong>{roundSummary.finalHaths[1]}</strong> Haths</div>
              <div className="text-xs text-emerald-300 pt-1">
                Next Dealer (Loser Penalty): <strong>{getPlayerName(roundSummary.nextDealer)}</strong>
              </div>
            </div>
            {playMode !== 'ONLINE' || roomIsHost ? <button
              onClick={dealNextRound}
              disabled={roundTransitionPending}
              className="w-full py-3 bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold rounded-xl disabled:opacity-50"
            >{roundTransitionPending ? 'Starting next round…' : 'Deal Next Round'}</button> : <p className="text-emerald-200">Waiting for the host to deal the next round.</p>}
            {roundSummary.forfeit && <button
              onClick={() => playMode === 'ONLINE' ? leaveRoom() : setScreen('MENU')}
              className="w-full py-2 border border-emerald-500 text-emerald-100 font-bold rounded-xl"
            >{playMode === 'ONLINE' ? 'Leave after forfeit' : 'Return to mode menu'}</button>}
          </div>
        </div>
      )}
    </div>
  );
}

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(<App />);
