const SUITS = [
  { id: 'SPADES', symbol: '♠', color: 'text-slate-900' },
  { id: 'HEARTS', symbol: '♥', color: 'text-red-600' },
  { id: 'DIAMONDS', symbol: '♦', color: 'text-red-600' },
  { id: 'CLUBS', symbol: '♣', color: 'text-slate-900' }
];

const RANKS = [
  { value: 2, label: '2' }, { value: 3, label: '3' }, { value: 4, label: '4' },
  { value: 5, label: '5' }, { value: 6, label: '6' }, { value: 7, label: '7' },
  { value: 8, label: '8' }, { value: 9, label: '9' }, { value: 10, label: '10' },
  { value: 11, label: 'J' }, { value: 12, label: 'Q' }, { value: 13, label: 'K' },
  { value: 14, label: 'A' }
];

function createDeck(playerCount) {
  const deckCount = playerCount > 6 ? 2 : 1;
  let deck = [];
  for (let d = 0; d < deckCount; d++) {
    for (const suit of SUITS) {
      for (const rank of RANKS) {
        deck.push({
          id: `${d}-${suit.id}-${rank.value}`,
          deckIndex: d,
          suit: suit.id,
          symbol: suit.symbol,
          color: suit.color,
          rank: rank.value,
          label: rank.label,
          isMindi: rank.value === 10
        });
      }
    }
  }

  // Equal distribution rule: remove "2"s until total_cards % playerCount === 0
  while (deck.length % playerCount !== 0) {
    const twoIndex = deck.findIndex(c => c.rank === 2);
    if (twoIndex !== -1) deck.splice(twoIndex, 1);
    else break;
  }

  // Shuffle
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function dealCards(deck, playerCount) {
  const hands = Array.from({ length: playerCount }, () => []);
  deck.forEach((card, idx) => {
    hands[idx % playerCount].push(card);
  });
  const suitOrder = { SPADES: 0, HEARTS: 1, DIAMONDS: 2, CLUBS: 3 };
  hands.forEach(hand => {
    hand.sort((a, b) => {
      if (suitOrder[a.suit] !== suitOrder[b.suit]) {
        return suitOrder[a.suit] - suitOrder[b.suit];
      }
      return a.rank - b.rank;
    });
  });
  return hands;
}

function getLegalCards(hand, currentHath) {
  if (!currentHath || currentHath.length === 0) return hand;
  const ledSuit = currentHath[0].card.suit;
  const matching = hand.filter(c => c.suit === ledSuit);
  return matching.length > 0 ? matching : hand;
}

function getProvisionalHathWinner(currentHath, trumpSuit) {
  if (!currentHath || currentHath.length === 0) return null;
  let best = currentHath[0];
  for (let i = 1; i < currentHath.length; i++) {
    const play = currentHath[i];
    const c = play.card;
    const b = best.card;

    const cIsTrump = trumpSuit && c.suit === trumpSuit;
    const bIsTrump = trumpSuit && b.suit === trumpSuit;

    if (cIsTrump && !bIsTrump) {
      best = play;
    } else if (c.suit === b.suit) {
      // 2-Deck Duplicate Rule: >= ensures the SECOND identical card wins
      if (c.rank >= b.rank) {
        best = play;
      }
    }
  }
  return best;
}

function chooseBotCard(hand, currentHath, trumpSuit, playerCount) {
  const legal = getLegalCards(hand, currentHath);
  if (legal.length === 1) return legal[0];

  // Leading the Hath
  if (currentHath.length === 0) {
    const nonTrumpAce = legal.find(c => c.rank === 14 && c.suit !== trumpSuit);
    if (nonTrumpAce) return nonTrumpAce;
    const safeCards = [...legal].sort((a, b) => {
      if (a.isMindi !== b.isMindi) return a.isMindi ? 1 : -1;
      return a.rank - b.rank;
    });
    return safeCards[0];
  }

  // Following the Hath
  const bestPlay = getProvisionalHathWinner(currentHath, trumpSuit);
  const mySeat = (currentHath[currentHath.length - 1].seat + 1) % playerCount;
  const isTeammateWinning = (bestPlay.seat % 2) === (mySeat % 2);

  if (isTeammateWinning) {
    const mindi = legal.find(c => c.isMindi);
    if (mindi) return mindi;
    const lowest = [...legal].sort((a, b) => a.rank - b.rank);
    return lowest[0];
  } else {
    const sortedHigh = [...legal].sort((a, b) => b.rank - a.rank);
    return sortedHigh[0];
  }
}

window.GameEngine = {
  SUITS,
  createDeck,
  dealCards,
  getLegalCards,
  getProvisionalHathWinner,
  chooseBotCard
};
