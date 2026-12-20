// Pull a sheet down to close it, like the sheets in iOS. Phones only, only while the sheet is scrolled
// to the top, and never while a field, a slider or a swipeable set row has the touch. A sheet with
// something typed in it springs back instead of closing, so a pull never throws text away.
const CSS = `@media(max-width:700px){.modal{position:relative}.modal:before{content:'';position:absolute;top:8px;left:50%;width:38px;height:5px;margin-left:-19px;border-radius:3px;background:#ffffff2e;pointer-events:none}}`;
const SKIP = 'input,textarea,select,[contenteditable],.set-swipe,.mg,canvas,video';
// True when any field in the sheet differs from how the sheet opened.
export function isDirty(root) {
  return [...root.querySelectorAll('input,textarea,select')].some(f => {
    if (f.type === 'hidden' || f.disabled) return false;
    if (f.type === 'checkbox' || f.type === 'radio') return f.checked !== f.defaultChecked;
    if (f.type === 'file') return f.files?.length > 0;
    if (f.tagName === 'SELECT') return f.selectedIndex !== Math.max(0, [...f.options].findIndex(o => o.defaultSelected));
    return f.value !== f.defaultValue;
  });
}

export function installSheetSwipe({close, canClose = () => true}) {
  if (typeof document === 'undefined' || typeof matchMedia !== 'function') return;
  const style = document.createElement('style'); style.id = 'sheet-swipe-css'; style.textContent = CSS; document.head.appendChild(style);
  let drag = null;
  document.addEventListener('touchstart', e => {
    const panel = e.target.closest?.('.modal');
    drag = null;
    if (!panel || e.touches.length !== 1 || e.target.closest(SKIP) || panel.scrollTop > 0 || !matchMedia('(max-width: 700px)').matches) return;
    drag = {panel, overlay: panel.parentElement, x0: e.touches[0].clientX, y0: e.touches[0].clientY, t0: performance.now(), dy: 0, active: false};
  }, {passive: true});
  document.addEventListener('touchmove', e => {
    if (!drag) return;
    const dy = e.touches[0].clientY - drag.y0, dx = e.touches[0].clientX - drag.x0;
    if (!drag.active) {
      if (dy < -4 || drag.panel.scrollTop > 0 || Math.abs(dx) > Math.max(10, dy)) { drag = null; return; }
      if (dy < 10) return;
      drag.active = true; drag.y0 += 10; drag.t0 = performance.now();
      // The entrance animations fill forwards and would win over the inline transform, so stop them.
      drag.panel.style.animation = 'none'; drag.overlay.style.animation = 'none';
      drag.panel.style.transition = 'none'; drag.overlay.style.transition = 'none';
    }
    drag.dy = Math.max(0, e.touches[0].clientY - drag.y0);
    drag.panel.style.transform = `translateY(${drag.dy}px)`;
    drag.overlay.style.opacity = String(Math.max(.3, 1 - drag.dy / 700));
    e.preventDefault();
  }, {passive: false});
  const end = () => {
    const d = drag; drag = null;
    if (!d?.active) return;
    const speed = d.dy / Math.max(1, performance.now() - d.t0);
    if ((d.dy > 120 || (d.dy > 45 && speed > .5)) && canClose() && !isDirty(d.panel)) {
      d.panel.style.transition = 'transform .2s cubic-bezier(.4,0,1,1)'; d.overlay.style.transition = 'opacity .2s ease-out';
      d.panel.style.transform = `translateY(${innerHeight}px)`; d.overlay.style.opacity = '0';
      setTimeout(close, 190);
    } else {
      d.panel.style.transition = 'transform .32s cubic-bezier(.2,1.25,.4,1)'; d.overlay.style.transition = 'opacity .25s';
      d.panel.style.transform = ''; d.overlay.style.opacity = '';
    }
  };
  document.addEventListener('touchend', end);
  document.addEventListener('touchcancel', end);
}
