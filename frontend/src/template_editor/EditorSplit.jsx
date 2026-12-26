import React, { useLayoutEffect, useRef } from 'react';
import './editor-split.css';

/** Две области прокрутки; высота учитывает реальное положение редактора и шапки. */
export function EditorSplit({ children }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const root = ref.current;
    let frame = 0;
    let disposed = false;
    const measure = () => {
      if (disposed) return;
      const top = root.getBoundingClientRect().top + window.scrollY;
      const main = root.closest('main');
      const bottom = main ? parseFloat(getComputedStyle(main).paddingBottom) || 0 : 16;
      const offset = Math.ceil(top + bottom) + 'px';
      if (root.style.getPropertyValue('--te-workspace-offset') !== offset) {
        root.style.setProperty('--te-workspace-offset', offset);
      }
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const observer = new ResizeObserver(schedule);
    for (let ancestor = root.parentElement; ancestor; ancestor = ancestor.parentElement) {
      observer.observe(ancestor);
      for (const sibling of ancestor.children) {
        if (!sibling.contains(root)) observer.observe(sibling);
      }
    }
    measure();
    window.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('resize', schedule);
    document.fonts.ready.then(schedule);
    return () => {
      disposed = true;
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      window.visualViewport?.removeEventListener('resize', schedule);
    };
  }, []);
  const panes = React.Children.toArray(children);
  return (
    <div className="te-split te-workspace" ref={ref}>
      {panes.map((child, index) => (
        <div
          key={index}
          className="te-workspace-pane"
          role="region"
          aria-label={index === 0 ? 'Прокрутка структуры квартиры' : 'Прокрутка настроек шаблона'}
          tabIndex={0}
        >
          {child}
        </div>
      ))}
    </div>
  );
}
