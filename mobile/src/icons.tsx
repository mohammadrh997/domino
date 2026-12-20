import Svg, { Circle, Path, Rect } from 'react-native-svg';

/** The website's little line icons, drawn the same way. */

export function EyeIcon({ size = 18, color }: { size?: number; color: string }) {
  return (
    <Svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
      <Circle cx={12} cy={12} r={3} />
    </Svg>
  );
}

export function SheetIcon({ size = 18, color }: { size?: number; color: string }) {
  return (
    <Svg viewBox="0 0 24 24" width={size} height={size}>
      <Rect x={5} y={3} width={14} height={18} rx={2} stroke={color} strokeWidth={2} fill="none" />
      <Path d="M8.5 8h7M8.5 12h7M8.5 16h4" stroke={color} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}

export function SpeakerIcon({ off, size = 18, color }: { off: boolean; size?: number; color: string }) {
  return (
    <Svg viewBox="0 0 24 24" width={size} height={size}>
      <Path d="M4 9h4l5-4v14l-5-4H4z" fill={color} />
      {off ? (
        <Path d="M17 9l5 6M22 9l-5 6" stroke={color} strokeWidth={2} strokeLinecap="round" />
      ) : (
        <Path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" stroke={color} strokeWidth={2} fill="none" strokeLinecap="round" />
      )}
    </Svg>
  );
}

export function MicIcon({ off, size = 18, color }: { off?: boolean; size?: number; color: string }) {
  return (
    <Svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Rect x={9} y={3} width={6} height={11} rx={3} />
      <Path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" />
      {off && <Path d="M4 3l16 18" />}
    </Svg>
  );
}

export function HangUpIcon({ size = 16, color }: { size?: number; color: string }) {
  return (
    <Svg viewBox="0 0 24 24" width={size} height={size} fill={color}>
      <Path d="M12 9c-3.2 0-6.2.9-8.6 2.6-.6.4-.8 1.2-.5 1.8l1.2 2.2c.3.6 1 .9 1.6.7l2.7-.9c.5-.2.9-.7.9-1.3v-1.6c1.8-.5 3.6-.5 5.4 0v1.6c0 .6.4 1.1.9 1.3l2.7.9c.6.2 1.3-.1 1.6-.7l1.2-2.2c.3-.6.1-1.4-.5-1.8C18.2 9.9 15.2 9 12 9z" />
    </Svg>
  );
}

/** Someone you've muted for yourself. */
export function SilencedIcon({ size = 13, color }: { size?: number; color: string }) {
  return (
    <Svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
      <Path d="M16 9.5l5 5M21 9.5l-5 5" />
    </Svg>
  );
}
