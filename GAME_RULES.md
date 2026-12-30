# Mindi Coat & Bavaniyo — Complete Game Rules & UI Specs (Version 1.1)

## 1. Players & Teams

- **Player count:** Minimum 4 players. Players can be added in increments of 2 (4, 6, 8, etc.).
- **Teams:** Two alternating teams:
  - **Team A:** Even seats (`0, 2, 4...`). Seat `0` is the human player.
  - **Team B:** Odd seats (`1, 3, 5...`).
  - **Seat badges:** `P` means partner (a teammate on the same team). `H` shows how many Haths that player has won. Player boxes do not show remaining card counts.
- **Single-player fill:** If 1 human plays solo, all remaining seats are automatically controlled by computer AI bots.

## 2. Deck Setup & Equal Dealing

- **4 or 6 players:** Use 1 standard 52-card deck.
- **More than 6 players (8+):** Use 2 standard 52-card decks (104 cards).
- **Equal distribution rule:** If the total cards cannot be divided equally among all players, remove `2` cards of any suit until `total_cards % player_count == 0`. For example, with 6 players and 52 cards, remove four `2`s so 48 cards deal 8 cards each.

## 3. Winning a “Hath” (Trick) & Duplicate Card Tie-Breaker

- **Hath definition:** One full round where every player plays 1 card on the table is called a **Hath**.
- **Following suit:** Players must follow the led suit if they hold any card of that suit.
- **Hath winner:** The highest trump card wins the Hath. If no trump is played, the highest card of the led suit wins.
- **2-deck duplicate rule:** When playing with 2 decks (104 cards), if two players play the exact same highest winning card (for example, two Kings of Hearts), the **second** identical card played wins the Hath.
- **Next Hath lead:** The individual player who wins the Hath collects those cards for their team and starts the next Hath by playing the first card on the table.

## 4. Trump (Hukum) Selection Modes

### Option 1: Kaipe Mode

- No trump is set at the beginning of the round.
- The first time any player cannot follow the led suit, whatever suit they play immediately becomes the trump suit for the rest of the round.

### Option 2: Hidden Card Mode

- The player immediately next to the dealer, `(current_dealer + 1) % player_count`, selects 1 card from their hand and places it face-down as the hidden trump.
- When a player cannot follow the led suit, they get two choices:
  1. **Reveal Trump:** Ask to open the hidden card, revealing the trump suit to everyone, then play a card. The player must play trump if able; otherwise, they may play any card.
  2. **Skip Reveal:** Play any off-suit card without revealing the hidden trump.
- **Restriction:** The player who hid the trump card cannot ask to reveal it when short-suited. Only the other players can reveal it.
- **Final Hath:** If the hidden card has not been revealed by the time the hider has no other cards, reveal and return it to the hider's hand automatically so the final Hath can be completed with every player.

## 5. Win Condition: Regular Win, “Mindi Coat”, & “Bavaniyo”

Every `10` card is a **Mindi** (4 Mindis in 1-deck mode; 8 Mindis in 2-deck mode).

The match tracks two persistent states across rounds: `coat_holding_team` and `bavaniyo_holding_team`. Both default to `NONE`.

### Tier 1: Bavaniyo (Ultimate Clean Sweep — All 10s + All Haths)

- **Triggering Bavaniyo:** If a team wins every single Hath in a round (100% of all Haths, which automatically includes all `10`s), they achieve a **Bavaniyo**.
- **Bavaniyo penalty state:** While `bavaniyo_holding_team != NONE`, the opposing team is trapped in Bavaniyo penalty. They keep losing and keep dealing every subsequent round until they pull off a Bavaniyo of their own (sweeping every Hath and every `10` in a single round).
- Winning partial `10`s or Haths does not clear Bavaniyo. Only a full sweep of all Haths resets `bavaniyo_holding_team` to `NONE`.

### Tier 2: Mindi Coat (All 10s, But Not All Haths)

- **Triggering a Mindi Coat:** If `bavaniyo_holding_team == NONE` and a team collects all `10`s (4/4 or 8/8) without winning every Hath, they become the `coat_holding_team`.
- **Coat penalty state:** While `coat_holding_team != NONE`, the defending team wins a round as soon as they capture even one `10` (passing the deal to the Coat-holding team). The Coat penalty remains active until the defending team sweeps all `10`s in a single round, which resets `coat_holding_team` to `NONE`.

### Tier 3: Normal State (Neither Coat nor Bavaniyo Active)

- The team that collects more `10`s wins the round.
- If both teams tie on `10`s (for example, 2–2), the team with more total Haths won wins the round.

## 6. Dealer Rotation Rule (“Loser Deals” + Same-Team Rotation)

- **Round 1:** Seat `0` starts as the initial dealer.
- **Loser penalty:** Dealing is a penalty for losing the round:
  - If the current dealing team **loses** the round (including while trapped under a Bavaniyo hold), they must continue dealing. The deal rotates strictly to the next teammate on that same losing team: `next_dealer = (current_dealer + 2) % player_count`.
  - If the current dealing team **wins** the round, they escape dealing. The deal passes to the losing team: `next_dealer = (current_dealer + 1) % player_count`.
- **Round start order:**
  - In **Hidden Card Mode**, the player immediately next to the dealer, `(current_dealer + 1) % player_count`, hides the trump card.
  - The player two seats after the dealer, `(current_dealer + 2) % player_count`, leads the first Hath.

## 7. Live Hath & Scoreboard UI Requirements

- **Active Hath holder indicator:** During every Hath, highlight the card and player seat currently winning the active trick on the table (for example, a **Winning Hath** badge or glowing border) so players immediately see who is leading the trick in real time.
- **Live Hath & Mindi counters:**
  - Display each team's total collected **Mindis (10s)** and total collected **Haths** prominently in the top scoreboard.
  - Display a live individual Hath badge next to each player's seat showing how many Haths that specific player has won in the current round.
