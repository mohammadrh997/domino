/**
 * On a phone, take the whole screen when a game starts: no address bar, no phone bars.
 * Browsers only allow this straight from a tap, so call it inside the button's click handler.
 * Not on a computer (it would be a surprise there), and not when already full screen or running
 * as the installed app, which opens full screen on its own. iPhones don't offer it to web pages:
 * nothing happens there.
 */
export function goFullscreen() {
  if (!matchMedia('(pointer: coarse)').matches) return;
  if (document.fullscreenElement || matchMedia('(display-mode: fullscreen)').matches) return;
  const el = document.documentElement;
  if (!el.requestFullscreen) return;
  el.requestFullscreen({ navigationUI: 'hide' }).catch(() => {
    /* refused (no tap, or not allowed here): carry on as we are */
  });
}
