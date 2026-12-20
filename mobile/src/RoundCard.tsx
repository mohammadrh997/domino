import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { PlayerView } from '@domino/engine';
import { C } from './theme';
import { Btn, LinkBtn } from './ui';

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
}) {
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

  return (
    <View style={[styles.card, { borderColor: tone }]}>
      {gameOver ? (
        <Text style={[styles.gameVerdict, { color: youWonGame || watching ? C.brassHi : C.cream }]}>
          {youWonGame
            ? teams
              ? 'Your team wins the game! 🎉'
              : 'You win the game! 🎉'
            : `${sideLabel(view.winningTeam!)} win${teams ? '' : 's'} the game`}
        </Text>
      ) : (
        <Text style={styles.title}>Round {view.round}</Text>
      )}
      <View style={styles.verdictRow}>
        <Text style={styles.verdict} numberOfLines={1}>
          {verdict}
        </Text>
        {r.winningTeam !== null && <Text style={styles.points}>+{r.points}</Text>}
      </View>
      <Text style={styles.why}>{why}</Text>

      <View style={styles.actions}>
        {gameOver ? (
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
          <Text style={styles.waiting}>Waiting for {waitText(waitingFor)}…</Text>
        ) : (
          <Btn title="Next round" primary onPress={onNext} />
        )}
        {gameOver && <LinkBtn title="Leave room" onPress={onQuit} />}
      </View>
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
  card: {
    backgroundColor: 'rgba(26,15,8,0.95)',
    borderRadius: 16,
    borderWidth: 2,
    padding: 14,
  },
  title: { color: C.creamDim, fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 1 },
  gameVerdict: { fontSize: 19, fontWeight: '800', marginBottom: 2 },
  verdictRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8, marginTop: 2 },
  verdict: { color: C.cream, fontSize: 19, fontWeight: '800', flexShrink: 1 },
  points: { color: C.brassHi, fontSize: 19, fontWeight: '800' },
  why: { color: C.creamDim, fontSize: 13, marginTop: 2 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginTop: 10 },
  waiting: { color: C.creamDim, fontStyle: 'italic', flexShrink: 1 },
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
