/* The camera transforms one world layer. Card coordinates and exports stay local. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const clampZoom = scale => Math.max(.2, Math.min(4, scale));

  // A sheet drag starts on its grabber. Its scrollable controls keep native touch behavior.
  function installSheet(shell) {
    const handle = $('sheetHandle');
    const inspector = $('inspector');
    const phone = matchMedia('(max-width: 740px)');
    let compact, expanded, gesture = null, suppressClick = false;

    function settle(large) {
      shell.dataset.sheet = large ? 'expanded' : 'compact';
      handle.setAttribute('aria-expanded', String(large));
      const label = large ? '缩小设置面板' : '展开设置面板';
      handle.setAttribute('aria-label', label);
      handle.title = label;
      shell.style.removeProperty('--sheet-height');
      delete shell.dataset.sheetDragging;
    }

    function cancel(event) {
      if (!gesture || (event?.pointerId != null && event.pointerId !== gesture.id)) return;
      const previous = gesture;
      gesture = null;
      suppressClick = true;
      settle(previous.wasLarge);
      if (handle.hasPointerCapture(previous.id)) handle.releasePointerCapture(previous.id);
    }

    function resize() {
      cancel();
      const h = shell.clientHeight;
      compact = Math.min(252, Math.max(126, Math.round(h * .285)));
      expanded = Math.max(compact + 48, Math.min(476, Math.round(h * .50), h - 245));
      shell.style.setProperty('--compact-height', compact + 'px');
      shell.style.setProperty('--expanded-height', expanded + 'px');
    }

    handle.addEventListener('pointerdown', event => {
      if (!phone.matches || event.button !== 0 || !event.isPrimary || gesture) return;
      suppressClick = false;
      const height = inspector.getBoundingClientRect().height;
      gesture = {id:event.pointerId, y:event.clientY, height, moved:false,
        lastY:event.clientY, lastTime:event.timeStamp, speed:0,
        wasLarge:shell.dataset.sheet === 'expanded'};
      // Catch an in-flight snap exactly where the finger takes hold.
      shell.style.setProperty('--sheet-height', height + 'px');
      shell.dataset.sheetDragging = 'true';
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener('pointermove', event => {
      if (!gesture || gesture.id !== event.pointerId) return;
      const delta = gesture.y - event.clientY;
      if (!gesture.moved && Math.abs(delta) < 4) return;
      gesture.moved = true;
      const dt = Math.max(1, event.timeStamp - gesture.lastTime);
      gesture.speed = (gesture.lastY - event.clientY) / dt;
      gesture.lastTime = event.timeStamp;
      gesture.lastY = event.clientY;
      const height = Math.max(compact, Math.min(expanded, gesture.height + delta));
      shell.style.setProperty('--sheet-height', height + 'px');
    });
    handle.addEventListener('pointerup', event => {
      if (!gesture || gesture.id !== event.pointerId) return;
      const previous = gesture;
      gesture = null;
      if (!previous.moved) {
        settle(previous.wasLarge); // Native click handles taps, keyboard and VoiceOver.
        return;
      }
      suppressClick = true;
      const delta = previous.y - event.clientY;
      const velocity = event.timeStamp - previous.lastTime < 90 ? previous.speed : 0;
      const quickSwipe = Math.abs(velocity) > .45 && Math.abs(delta) >= 18;
      settle(quickSwipe ? velocity > 0 : previous.height + delta > (compact + expanded) / 2);
    });
    handle.addEventListener('pointercancel', cancel);
    handle.addEventListener('lostpointercapture', cancel);
    handle.addEventListener('click', event => {
      if (suppressClick && event.detail !== 0) {suppressClick = false; return;}
      settle(shell.dataset.sheet !== 'expanded');
    });
    handle.addEventListener('keydown', event => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      settle(event.key === 'ArrowUp');
    });
    window.addEventListener('blur', cancel);
    window.addEventListener('resize', resize);
    settle(false);
    resize();
    return {cancel, compact:() => settle(false), phone};
  }

  function install({onTool,hitOverhang}) {
    const viewport = $('boardViewport'), shell = $('boardShell');
    const origin = $('boardOrigin'), world = $('boardWorld'), surface = $('surface');
    const zoomValue = $('boardZoomValue'), handButton = $('handMode');
    const tabs = Array.from(shell.querySelectorAll('[role=tab]'));
    const panelBody = shell.querySelector('.panel-body');
    const tabScroll = new Map();
    const sheet = installSheet(shell);
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    let tabAnimation;
    reducedMotion.addEventListener('change', () => tabAnimation?.cancel());
    const pointers = new Map();
    let x = 0, y = 0, scale = 1, hand = false, space = false;
    let drag = null, pinch = null;

    function draw() {
      world.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + scale + ')';
      const center = origin.getBoundingClientRect();
      const spacing = 20 * scale;
      viewport.style.setProperty('--grid-x', ((center.x + x) % spacing) + 'px');
      viewport.style.setProperty('--grid-y', ((center.y + y) % spacing) + 'px');
      viewport.style.setProperty('--grid-size', spacing + 'px');
      zoomValue.value = Math.round(scale * 100) + '%';
      $('boardZoomOut').disabled = scale <= .2;
      $('boardZoomIn').disabled = scale >= 4;
    }

    function fit() {
      x = 0; y = 0; scale = 1;
      draw();
    }

    // Keep the world point underneath the previous screen position at the
    // new position, for both cursor-centred zoom and translating a pinch.
    function zoomAround(previous, next, nextScale) {
      const center = origin.getBoundingClientRect();
      const ratio = clampZoom(nextScale) / scale;
      x = next.x - center.x - (previous.x - center.x - x) * ratio;
      y = next.y - center.y - (previous.y - center.y - y) * ratio;
      scale = clampZoom(nextScale);
      draw();
    }

    function setHand(enabled) {
      hand = Boolean(enabled);
      viewport.dataset.hand = String(hand);
      handButton.setAttribute('aria-pressed', String(hand));
    }

    function setInspector(open) {
      if (!open) sheet.cancel();
      shell.dataset.inspector = open ? 'open' : 'closed';
      $('inspector').inert = !open;
      $('inspector').hidden = !open;
      $('inspectorOpen').hidden = open;
      $('inspectorOpen').setAttribute('aria-expanded', String(open));
      draw();
    }

    function showTab(id) {
      const selected = $('tab-' + id);
      if (!selected) return;
      const previous = tabs.find(tab => tab.getAttribute('aria-selected') === 'true');
      if (shell.dataset.focus === 'true') focusMode(false);
      setInspector(true);
      if (previous === selected) return;
      if (previous) tabScroll.set(previous.id, panelBody.scrollTop);
      for (const tab of tabs) {
        const active = tab === selected;
        tab.setAttribute('aria-selected', String(active));
        tab.tabIndex = active ? 0 : -1;
        $(tab.getAttribute('aria-controls')).hidden = !active;
      }
      panelBody.scrollTop = tabScroll.get(selected.id) || 0;
      tabAnimation?.cancel();
      if (!reducedMotion.matches) {
        const panel = $(selected.getAttribute('aria-controls'));
        const shift = tabs.indexOf(selected) > tabs.indexOf(previous) ? 6 : -6;
        tabAnimation = panel.animate([{opacity:.52, transform:'translateX(' + shift + 'px)'}, {opacity:1, transform:'none'}],
          {duration:165, easing:'cubic-bezier(.2,.76,.3,1)'});
      }
      if (id !== 'stickers' && surface.dataset.tool === 'sticker') onTool('tilt');
    }

    for (const [index, tab] of tabs.entries()) {
      tab.addEventListener('click', () => showTab(tab.id.slice(4)));
      tab.addEventListener('keydown', event => {
        const nextIndex = {ArrowLeft:(index - 1 + tabs.length) % tabs.length,
          ArrowRight:(index + 1) % tabs.length, Home:0, End:tabs.length - 1}[event.key];
        if (nextIndex === undefined) return;
        event.preventDefault();
        const next = tabs[nextIndex];
        next.click(); next.focus({preventScroll:true});
      });
    }
    $('inspectorClose').onclick = () => {setInspector(false); $('inspectorOpen').focus();};
    $('inspectorOpen').onclick = () => {setInspector(true); tabs.find(tab => tab.tabIndex === 0).focus();};
    $('inspector').addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.target.matches('select,input[type=color]')) return;
      event.preventDefault();
      if (sheet.phone.matches && shell.dataset.sheet === 'expanded') {
        sheet.compact();
        $('sheetHandle').focus({preventScroll:true});
      } else {
        $('inspectorClose').click();
      }
    });
    $('quickPhoto').onclick = () => $('file').click();
    handButton.onclick = () => {setHand(true); onTool('hand');};
    $('boardFit').onclick = fit;
    for (const [id, factor] of [['boardZoomOut',1/1.25], ['boardZoomIn',1.25]]) {
      $(id).onclick = () => {
        const center = origin.getBoundingClientRect();
        zoomAround(center, center, scale * factor);
      };
    }

    function focusMode(active) {
      sheet.cancel();
      shell.dataset.focus = String(active);
      const button = $('expand');
      button.setAttribute('aria-pressed', String(active));
      button.title = active ? '退出专注预览' : '专注预览';
      button.setAttribute('aria-label', button.title);
      button.querySelector('use').setAttribute('href', active ? '#i-close' : '#i-full');
      draw();
    }
    $('expand').onclick = () => focusMode(shell.dataset.focus !== 'true');

    viewport.addEventListener('wheel', event => {
      event.preventDefault();
      const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
      const cursor = {x:event.clientX, y:event.clientY};
      if (event.shiftKey && !event.ctrlKey) {
        x -= (event.deltaX || event.deltaY) * units;
        draw();
      } else {
        zoomAround(cursor, cursor, scale * Math.exp(-event.deltaY * units * .002));
      }
    }, {passive:false});

    function stopEvent(event) {
      event.preventDefault();
      event.stopPropagation();
    }
    function point(event) {return {x:event.clientX,y:event.clientY};}
    function capture(id) {
      if (!viewport.hasPointerCapture(id)) viewport.setPointerCapture(id);
    }
    function touchIds() {
      return [...pointers].filter(([,p]) => p.type === 'touch').map(([id]) => id);
    }
    function fingers(ids) {
      const a = pointers.get(ids[0]), b = pointers.get(ids[1]);
      return {x:(a.x+b.x)/2, y:(a.y+b.y)/2, distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))};
    }
    viewport.addEventListener('pointerdown', event => {
      if (event.button !== 0 && event.button !== 1) return;
      pointers.set(event.pointerId,{...point(event),type:event.pointerType});
      const ids = touchIds();
      if (ids.length > 1) {
        onTool('cancelDrag');
        drag = null;
        const pair = ids.slice(0,2);
        for (const id of pair) capture(id);
        pinch = {ids:pair,last:fingers(pair)};
        viewport.classList.add('dragging');
        stopEvent(event);
      } else if (hand || space || event.button === 1 || (!surface.contains(event.target) && !hitOverhang?.(event))) {
        drag = {id:event.pointerId,last:point(event)};
        capture(event.pointerId);
        viewport.classList.add('dragging');
        stopEvent(event);
      }
    },true);
    viewport.addEventListener('pointermove', event => {
      const pointer = pointers.get(event.pointerId);
      if (!pointer) return;
      Object.assign(pointer,point(event));
      if (pinch) {
        const next = fingers(pinch.ids);
        zoomAround(pinch.last, next, scale * next.distance / pinch.last.distance);
        pinch.last = next;
        stopEvent(event);
      } else if (drag?.id === event.pointerId) {
        x += pointer.x - drag.last.x;
        y += pointer.y - drag.last.y;
        drag.last = point(event);
        draw();
        stopEvent(event);
      }
    },true);

    function endPointer(event) {
      const cameraOwned = Boolean(pinch || drag?.id === event.pointerId);
      pointers.delete(event.pointerId);
      if (pinch?.ids.includes(event.pointerId)) {
        const ids = touchIds();
        if (ids.length >= 2) {
          const pair=ids.slice(0,2);
          for (const id of pair) capture(id);
          pinch={ids:pair,last:fingers(pair)};
        } else {
          pinch = null;
          drag = ids.length ? {id:ids[0],last:{...pointers.get(ids[0])}} : null;
        }
      } else if (drag?.id === event.pointerId) {
        drag = null;
      }
      if (!drag && !pinch) viewport.classList.remove('dragging');
      if (cameraOwned) stopEvent(event);
    }
    window.addEventListener('pointerup', endPointer, true);
    window.addEventListener('pointercancel', endPointer, true);
    function setSpace(active) {
      space = active;
      viewport.classList.toggle('space-pan',space);
    }
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && shell.dataset.focus === 'true') focusMode(false);
      if (event.code !== 'Space' || event.target.closest('input,textarea,button,select,a,dialog,[contenteditable=true]')) return;
      event.preventDefault();
      setSpace(true);
    });
    document.addEventListener('keyup', event => {if (event.code === 'Space') setSpace(false);});
    window.addEventListener('blur', () => {
      setSpace(false);
      pointers.clear(); drag = null; pinch = null;
      viewport.classList.remove('dragging');
    });
    window.addEventListener('resize', draw);
    setInspector(true);
    setHand(false);
    return {setHand,showTab,fit};
  }
  window.BoardView = Object.freeze({install});
})();
