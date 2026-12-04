import type { SeatVoiceUi, VoiceUi } from './controller';

/**
 * Your voice chat buttons: join, then mute / unmute, and hang up.
 * `labelled` adds words, for the room screen where there's space.
 */
export function VoiceButtons({ v, labelled, className = '' }: { v: VoiceUi; labelled?: boolean; className?: string }) {
  if (!v.supported) return null;
  if (!v.joined) {
    return (
      <div className={`voice-btns ${className}`}>
        <button
          className={`voice-btn voice-join ${labelled ? 'voice-btn-wide' : ''}`}
          onClick={v.join}
          disabled={v.joining}
          aria-label="Join voice chat"
          title="Join voice chat"
        >
          <MicIcon />
          {labelled && <span>{v.joining ? 'Starting mic…' : 'Join voice chat'}</span>}
        </button>
      </div>
    );
  }
  return (
    <div className={`voice-btns ${className}`}>
      <button
        className={`voice-btn voice-on ${v.muted ? 'muted' : ''} ${v.speaking && !v.muted ? 'speaking' : ''} ${labelled ? 'voice-btn-wide' : ''}`}
        onClick={v.toggleMute}
        disabled={v.hostMuted}
        aria-pressed={v.muted}
        aria-label={v.hostMuted ? 'The host muted you' : v.muted ? 'Unmute your mic' : 'Mute your mic'}
        title={v.hostMuted ? 'The host muted you' : v.muted ? 'Unmute your mic' : 'Mute your mic'}
      >
        <MicIcon off={v.muted} />
        {labelled && <span>{v.hostMuted ? 'Muted by host' : v.muted ? 'Muted' : 'Mic on'}</span>}
      </button>
      <button className="voice-btn voice-leave" onClick={v.leave} aria-label="Leave voice chat" title="Leave voice chat">
        <HangUpIcon />
      </button>
    </div>
  );
}

/** The little mic on someone's name plate. Tap it to mute them for yourself. */
export function SeatMic({ voice, name, onToggle }: { voice: SeatVoiceUi; name: string; onToggle: () => void }) {
  const label = voice.silenced ? `Unmute ${name}` : `Mute ${name} for you`;
  return (
    <button
      className={[
        'seat-mic',
        voice.speaking && !voice.silenced ? 'speaking' : '',
        voice.silenced ? 'silenced' : '',
        voice.muted ? 'self-muted' : '',
        voice.linked ? '' : 'connecting',
      ].join(' ')}
      onClick={onToggle}
      aria-label={label}
      title={voice.linked ? label : `Connecting voice with ${name}…`}
    >
      {voice.silenced ? <SpeakerOffIcon /> : <MicIcon off={voice.muted} />}
    </button>
  );
}

export function MicIcon({ off }: { off?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" />
      {off && <path d="M4 3l16 18" />}
    </svg>
  );
}

function HangUpIcon() {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden fill="currentColor">
      <path d="M12 9c-3.2 0-6.2.9-8.6 2.6-.6.4-.8 1.2-.5 1.8l1.2 2.2c.3.6 1 .9 1.6.7l2.7-.9c.5-.2.9-.7.9-1.3v-1.6c1.8-.5 3.6-.5 5.4 0v1.6c0 .6.4 1.1.9 1.3l2.7.9c.6.2 1.3-.1 1.6-.7l1.2-2.2c.3-.6.1-1.4-.5-1.8C18.2 9.9 15.2 9 12 9z" />
    </svg>
  );
}

function SpeakerOffIcon() {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
      <path d="M16 9.5l5 5M21 9.5l-5 5" />
    </svg>
  );
}
