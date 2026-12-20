import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { PlayerView } from '@domino/engine';
import { C, F, TEX } from './theme';
import { useLite } from './lite';
import { Btn, LinkBtn, Texture } from './ui';

/** The end-of-round result (or the end of the game): who won, how many points, and what's next. */
export function RoundCard({
  view,
  names,
  sideLabel,
  teams,
  waiting,
  waitingFor,
  onNext,
  onLobby,
  onStartNow,
  onQuit,
  bots,
  onTakeSeat,
  replaying,
}: {
  view: PlayerView;
  names: string[];
  sideLabel: (side: number) => string;
  teams: boolean;
  waiting: boolean;
  waitingFor: string[];
  onNext: () => void;
  onLobby?: () => void;
  onStartNow?: () => void;
  onQuit: () => void;
  bots: boolean[];
  onTakeSeat?: (seat: number) => void;
  /** Looking back through the round's moves: the card folds away on its own, until you open it. */
  replaying: boolean;
}) {
  // null: not chosen, so it follows `replaying`.
  const [hidden, setHidden] = useState<boolean | null>(null);
  const lite = useLite();
  const folded = hidden ?? replaying;
  const r = view.roundResult!;
  const gameOver = view.phase === 'gameOver';
  const watching = view.spectating;
  const weWon = !watching && r.winningTeam !== null && r.winningTeam === view.yourTeam;
  const youWonGame = !watching && gameOver && view.winningTeam === view.yourTeam;

  let verdict: string;
  if (r.winningTeam === null) verdict = 'Tie: nobody scores';
  else if (watching) verdict = teams ? `${sideLabel(r.winningTeam)} win` : `${names[r.winner!]} wins`;
  else if (weWon) verdict = teams ? 'Your team wins!' : 'You win!';
  else verdict = teams ? 'Them win' : `${names[r.winner!]} wins`;

  let why: string;
  if (r.reason === 'domino') why = `${names[r.winner!]} went out`;
  else if (r.winner === null) why = 'Blocked: lowest hands tied';
  else why = `Blocked: ${names[r.winner]} had the lowest hand (${r.pips[r.winner]})`;

  const tone = r.winningTeam === null || watching ? C.brass : weWon ? C.ok : C.danger;
  const waitText = (s: string[]) => (s.length ? s.join(', ') : 'everyone');

  const action = gameOver ? (
    waiting ? (
      <>
        <Text style={styles.waiting}>Rematch! Waiting for {waitText(waitingFor)}…</Text>
        {onStartNow && <LinkBtn title="Start now" onPress={onStartNow} />}
      </>
    ) : (
      <>
        {onLobby && <Btn title="Back to room" onPress={onLobby} small />}
        <Btn title="Rematch" primary onPress={onNext} small />
      </>
    )
  ) : waiting ? (
    <Text style={styles.waiting} numberOfLines={2}>
      Waiting for {waitText(waitingFor)}…
    </Text>
  ) : (
    <Btn title="Next round" primary small onPress={onNext} style={styles.next} />
  );

  // Folded away, only the button is left, so the whole table shows (to look back over the round).
  if (folded) {
    return (
      <View style={styles.foldedRow}>
        <Pressable onPress={() => setHidden(false)} hitSlop={8} style={({ pressed }) => [styles.unfold, pressed && { opacity: 0.7 }]}>
          <Text style={[styles.unfoldText, { color: tone }]} numberOfLines={1}>
            ▴ {verdict}
            {r.winningTeam !== null ? ` +${r.points}` : ''}
          </Text>
        </Pressable>
        <View style={styles.foldedActions}>{action}</View>
      </View>
    );
  }

  const fold = (
    <Pressable onPress={() => setHidden(true)} hitSlop={10} style={({ pressed }) => [styles.fold, pressed && { opacity: 0.6 }]}>
      <Text style={styles.foldText}>▾</Text>
    </Pressable>
  );

  return (
    <View style={[styles.card, !lite && styles.cardShadow, { borderColor: tone }]}>
      <Texture source={TEX.walnut} />
      {gameOver && (
        <Text style={[styles.gameVerdict, { color: youWonGame || watching ? C.brassHi : C.cream }]}>
          {youWonGame
            ? teams
              ? 'Your team wins the game! 🎉'
              : 'You win the game! 🎉'
            : `${sideLabel(view.winningTeam!)} win${teams ? '' : 's'} the game`}
        </Text>
      )}
      {/* Like the website's: the result on the left, what's next on the right. */}
      <View style={styles.mainRow}>
        <View style={styles.result}>
          <View style={styles.verdictRow}>
            <Text style={[styles.verdict, tone === C.danger && styles.lost]} numberOfLines={1}>
              {verdict}
            </Text>
            {r.winningTeam !== null && <Text style={styles.points}>+{r.points}</Text>}
          </View>
          <Text style={styles.why} numberOfLines={2}>
            {why}
          </Text>
        </View>
        {fold}
        {!gameOver && <View style={styles.side}>{action}</View>}
      </View>
      {gameOver && (
        <View style={styles.actions}>
          {action}
          <LinkBtn title="Leave room" onPress={onQuit} />
        </View>
      )}
      {/* Watching: between rounds (or games) take a bot's seat, ready for the next one. */}
      {watching && onTakeSeat && bots.some(Boolean) && (
        <View style={styles.seats}>
          {bots.map((isBot, seat) => (isBot ? <Btn key={seat} small title={`Take ${names[seat]}'s seat`} onPress={() => onTakeSeat(seat)} /> : null))}
        </View>
      )}
    </View>
  );
}

/** Points per round, with the running totals underneath. */
export function ScoreSheet({
  view,
  sideLabel,
  roomCode,
  onClose,
}: {
  view: PlayerView;
  sideLabel: (side: number) => string;
  roomCode?: string;
  onClose: () => void;
}) {
  const sides = [view.yourTeam, 1 - view.yourTeam];
  return (
    <Pressable style={styles.sheet} onPress={() => {}}>
      <View style={styles.sheetHead}>
        <Text style={styles.sheetTitle}>Score sheet</Text>
        {roomCode && <Text style={styles.sheetRoom}>Room {roomCode}</Text>}
        <LinkBtn title="✕" onPress={onClose} />
      </View>
      <View style={styles.tr}>
        <Text style={[styles.td, styles.th, styles.colRound]}>#</Text>
        {sides.map((s) => (
          <Text key={s} style={[styles.td, styles.th]} numberOfLines={1}>
            {sideLabel(s)}
          </Text>
        ))}
      </View>
      {view.history.length === 0 && <Text style={styles.empty}>No rounds yet</Text>}
      {view.history.map((h) => (
        <View key={h.round} style={styles.tr}>
          <Text style={[styles.td, styles.colRound]}>{h.round}</Text>
          {h.winningTeam === null ? (
            <Text style={[styles.td, { flex: 2, color: C.creamDim }]}>tie</Text>
          ) : (
            sides.map((s) => (
              <Text key={s} style={[styles.td, h.winningTeam === s ? styles.scored : { color: C.creamDim }]}>
                {h.winningTeam === s ? h.points : '–'}
              </Text>
            ))
          )}
        </View>
      ))}
      <View style={[styles.tr, styles.total]}>
        <Text style={[styles.td, styles.colRound, styles.th]}>Total</Text>
        {sides.map((s) => (
          <Text key={s} style={[styles.td, styles.th, { color: C.brassHi }]}>
            {view.scores[s]}
          </Text>
        ))}
      </View>
      <Text style={styles.target}>First to {view.targetScore}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // A walnut panel, like the website's.
  card: {
    backgroundColor: C.walnut2,
    borderRadius: 18,
    borderWidth: 1.5,
    paddingVertical: 10,
    paddingHorizontal: 14,
    overflow: 'hidden',
  },
  cardShadow: { boxShadow: 'inset 0 1px 0 rgba(255,228,180,0.3), 0 12px 30px rgba(0,0,0,0.6)' },
  title: { color: C.creamDim, fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 1 },
  gameVerdict: { fontSize: 20, fontFamily: F.serif, marginBottom: 4 },
  mainRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  result: { flex: 1, minWidth: 0 },
  side: { maxWidth: '48%', alignItems: 'flex-end' },
  next: { paddingHorizontal: 16 },
  verdictRow: { flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  verdict: { color: C.cream, fontSize: 19, fontFamily: F.serif, flexShrink: 1 },
  points: { color: C.brassHi, fontSize: 19, fontFamily: F.serif },
  // A lost round reads in the website's soft red.
  lost: { color: '#f0a38f' },
  why: { color: C.creamDim, fontSize: 12, marginTop: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginTop: 10 },
  waiting: { color: C.creamDim, fontStyle: 'italic', flexShrink: 1, fontSize: 13 },
  fold: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.3)',
    borderWidth: 1,
    borderColor: 'rgba(216,180,106,0.3)',
  },
  foldText: { color: C.cream, fontSize: 14, lineHeight: 16 },
  foldedRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  unfold: {
    flexShrink: 1,
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 999,
    backgroundColor: 'rgba(26,15,8,0.9)',
    borderWidth: 1,
    borderColor: 'rgba(216,180,106,0.35)',
  },
  unfoldText: { fontFamily: F.serif, fontSize: 14 },
  foldedActions: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0, maxWidth: '60%' },
  seats: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  sheet: {
    backgroundColor: C.walnut1,
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: 'rgba(216,180,106,0.35)',
    maxHeight: '85%',
  },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 },
  sheetTitle: { color: C.cream, fontSize: 18, fontWeight: '800', flex: 1 },
  sheetRoom: { color: C.brassHi, fontWeight: '700' },
  tr: { flexDirection: 'row', paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: 'rgba(244,234,211,0.08)' },
  td: { flex: 1, color: C.cream, textAlign: 'center', fontSize: 15 },
  th: { fontWeight: '800' },
  colRound: { flex: 0.6, color: C.creamDim },
  scored: { color: C.cream, fontWeight: '700' },
  empty: { color: C.creamDim, textAlign: 'center', paddingVertical: 10 },
  total: { borderBottomWidth: 0, borderTopWidth: 1, borderTopColor: C.brassLo, marginTop: 4 },
  target: { color: C.creamDim, textAlign: 'center', marginTop: 8 },
});
