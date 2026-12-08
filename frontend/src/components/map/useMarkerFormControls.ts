import { useEffect, useState } from 'react';

const FORM_CONTROL = 'select, input, textarea, [contenteditable="true"]';

/**
 * Form controls inside a MapLibre `Marker` need this.
 *
 * MapLibre's Marker adds a native `mousedown` listener to its element that
 * calls `preventDefault()` (to stop the marker taking focus on click). That
 * also cancels the default action of every control inside the marker: a
 * native `<select>` never opens and a text field never gets focus. React's
 * `onMouseDown={e => e.stopPropagation()}` can't help, because React handles
 * events at its root, after the native event has already passed the marker.
 *
 * Returns a callback ref. Put it on the element that wraps the popup's
 * content: mousedowns on form controls inside it stop there, before they
 * reach the marker (or the map's drag handlers). Mousedowns elsewhere keep
 * the marker's behaviour.
 */
export function useMarkerFormControls<T extends HTMLElement = HTMLDivElement>() {
  const [element, setElement] = useState<T | null>(null);

  useEffect(() => {
    if (!element) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target && typeof target.closest === 'function' && target.closest(FORM_CONTROL)) {
        e.stopPropagation();
      }
    };
    element.addEventListener('mousedown', onMouseDown);
    return () => element.removeEventListener('mousedown', onMouseDown);
  }, [element]);

  return setElement;
}
