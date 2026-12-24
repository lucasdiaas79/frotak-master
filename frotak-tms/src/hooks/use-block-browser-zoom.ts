import * as React from "react";

const NO_ZOOM_VIEWPORT = "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no";

type TouchEventWithScale = TouchEvent & { scale?: number };

// Sem zoom do navegador no celular enquanto a pagina estiver montada (links publicos que o
// cliente e o motorista abrem como app). Ao desmontar, devolve a meta viewport e o
// touch-action originais: o painel autenticado e o portal do embarcador continuam iguais.
// - meta viewport sem escala: Android;
// - touch-action: manipulation: sem zoom de toque duplo, rolagem liberada;
// - gesturestart/gesturechange/gestureend e touchmove com dois dedos: iOS, que ignora
//   user-scalable=no. A rolagem com um dedo nao e afetada.
export function useBlockBrowserZoom(enabled: boolean) {
  React.useEffect(() => {
    if (!enabled || typeof document === "undefined") return;

    const root = document.documentElement;
    const existing = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    const viewport = existing ?? document.createElement("meta");
    if (!existing) {
      viewport.name = "viewport";
      document.head.appendChild(viewport);
    }
    const previousViewport = viewport.getAttribute("content");
    const previousTouchAction = root.style.touchAction;
    viewport.setAttribute("content", NO_ZOOM_VIEWPORT);
    root.style.touchAction = "manipulation";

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
      root.style.touchAction = previousTouchAction;
      if (!existing) viewport.remove();
      else if (previousViewport === null) viewport.removeAttribute("content");
      else viewport.setAttribute("content", previousViewport);
    };
  }, [enabled]);
}
