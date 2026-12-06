# Domino Rules

Standard double-six set: 28 tiles, pips 0–6.

## Modes

| | 2 players — Draw | 4 players — Block (partners) |
|---|---|---|
| Teams | Each player alone | 2 vs 2, partners sit across from each other and share one score |
| Tiles dealt | 8 each | 7 each |
| Boneyard | 12 tiles | None (all 28 dealt) |
| Can't play | Keep drawing until you get a playable tile; if the boneyard is empty, pass | Pass |
| Target score | **100** | **150** |

3 players are not allowed. Bots may fill empty seats.

## Turn order

- **First round**
  - 4 players: the player holding **6/6** starts and plays it.
  - 2 players: a **random** player starts, with any tile.
- **Later rounds:** the **winner of the previous round** starts, with any tile.
- Play passes to the **right**: after you, the player on your right plays.

## Playing

- A tile must match the pips on one of the two open ends of the line.
- If a tile fits both ends, the player chooses which end.
- If you have a playable tile, you must play (no passing by choice).

## End of a round

### Going out
A player who plays their last tile wins the round.
- 2 players: the winner scores the pips left in the opponent's hand.
- 4 players: the winning team scores the pips left in **both opponents'** hands.
- No rounding.

### Blocked game
Nobody can move (and in Draw, the boneyard is empty).
- The **player with the lowest individual pip count** wins the round and starts the next one.
- 2 players: the winner scores the opponent's pips.
- 4 players: the winner's team scores the pips of **both opponents**. The partner's hand doesn't count.
  - Example: I have 6, my partner 20, the opponents 10 and 12. I have the lowest hand, so I win, I start the next round, and our team scores 10 + 12 = **22**.
- If **partners** tie for the lowest hand, their team wins. If one of them made the blocking move, they start next; otherwise the one who comes first in turn order after the blocking move starts.
  - Example: I block with 11, my partner also has 11, the opponents 15 and 17. Our team scores 15 + 17 = **32**, and I start the next round.
- **Tie** for the lowest hand between players on opposing sides: nobody scores. The player who made the blocking move starts the next round.

## Winning the game
The first player/team to reach the target score (100 for 2 players, 150 for 4) wins.

## Turn timer
- Set by the room creator: off / 15s / 30s / 45s (adjustable per game).
- When time runs out, the game **plays a random valid tile** for that player.
- If the player has no valid tile, it draws (Draw mode) or passes (Block mode) for them.
