// Bloqueia o zoom do navegador no celular para a tela se comportar como app nativo.
// A meta viewport (maximum-scale=1, user-scalable=no) e o touch-action: manipulation do CSS
// cobrem o Android; o Safari do iOS ignora user-scalable=no, por isso a pinca e barrada aqui.
// A rolagem com um dedo nao e afetada: so gestos com dois dedos ou com escala sao cancelados.
type TouchEventWithScale = TouchEvent & { scale?: number };

export function blockBrowserZoom(): () => void {
  if (typeof document === "undefined") return () => {};

  const options: AddEventListenerOptions = { passive: false };
  const preventGesture = (event: Event) => event.preventDefault();
  const preventPinch = (event: Event) => {
    const touch = event as TouchEventWithScale;
    const scaled = typeof touch.scale === "number" && touch.scale !== 1;
    if (touch.touches.length > 1 || scaled) event.preventDefault();
  };

  const gestures = ["gesturestart", "gesturechange", "gestureend"];
  for (const type of gestures) document.addEventListener(type, preventGesture, options);
  document.addEventListener("touchmove", preventPinch, options);

  return () => {
    for (const type of gestures) document.removeEventListener(type, preventGesture, options);
    document.removeEventListener("touchmove", preventPinch, options);
  };
}
