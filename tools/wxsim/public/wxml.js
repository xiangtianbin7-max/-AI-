/* WXML → 虚拟节点 → DOM（带最小化 diff，保证 CSS 动画不会因 setData 重启）
 * 只覆盖本项目页面用到的语法：{{表达式}}、wx:if/elif/else、wx:for(-item/-index/key)、block、
 * bind/catch 事件、data-*、hover-class、常用内置组件。仅用于本地走查，不是微信运行时。 */
(function () {
  const VOID = new Set(['image', 'input', 'slider', 'icon', 'progress', 'switch', 'checkbox', 'radio']);

  // ───────── 解析 ─────────
  function parse(src) {
    const root = { tag: '#root', attrs: {}, children: [] };
    const stack = [root];
    let i = 0;
    const n = src.length;
    while (i < n) {
      if (src.startsWith('<!--', i)) {
        const e = src.indexOf('-->', i + 4);
        i = e < 0 ? n : e + 3;
        continue;
      }
      if (src[i] === '<' && src[i + 1] === '/') {
        const e = src.indexOf('>', i);
        const tag = src.slice(i + 2, e).trim();
        while (stack.length > 1) {
          const top = stack.pop();
          if (top.tag === tag) break;
        }
        i = e + 1;
        continue;
      }
      if (src[i] === '<' && /[a-zA-Z]/.test(src[i + 1] || '')) {
        let j = i + 1;
        while (j < n && /[\w\-:.]/.test(src[j])) j++;
        const tag = src.slice(i + 1, j);
        const attrs = {};
        let selfClose = false;
        while (j < n) {
          while (j < n && /\s/.test(src[j])) j++;
          if (src[j] === '/' && src[j + 1] === '>') { selfClose = true; j += 2; break; }
          if (src[j] === '>') { j++; break; }
          let k = j;
          while (k < n && !/[\s=>]/.test(src[k]) && !(src[k] === '/' && src[k + 1] === '>')) k++;
          const name = src.slice(j, k);
          j = k;
          while (j < n && /\s/.test(src[j])) j++;
          if (src[j] === '=') {
            j++;
            while (j < n && /\s/.test(src[j])) j++;
            const q = src[j];
            if (q === '"' || q === "'") {
              const e = src.indexOf(q, j + 1);
              attrs[name] = src.slice(j + 1, e);
              j = e + 1;
            } else {
              let e = j;
              while (e < n && !/[\s>]/.test(src[e])) e++;
              attrs[name] = src.slice(j, e);
              j = e;
            }
          } else if (name) {
            attrs[name] = true;
          } else {
            j++;
          }
        }
        const node = { tag, attrs, children: [] };
        stack[stack.length - 1].children.push(node);
        if (!selfClose && !VOID.has(tag)) stack.push(node);
        i = j;
        continue;
      }
      // 文本（跳过 {{ }} 内部的 < >）
      let j = i;
      let text = '';
      while (j < n) {
        if (src.startsWith('{{', j)) {
          const e = src.indexOf('}}', j + 2);
          const end = e < 0 ? n : e + 2;
          text += src.slice(j, end);
          j = end;
          continue;
        }
        if (src[j] === '<' && (src[j + 1] === '/' || src[j + 1] === '!' || /[a-zA-Z]/.test(src[j + 1] || ''))) break;
        text += src[j];
        j++;
      }
      if (text.trim()) stack[stack.length - 1].children.push({ tag: '#text', text });
      i = j;
    }
    return root;
  }

  // ───────── 表达式 ─────────
  const fnCache = new Map();
  function evalExpr(expr, scope) {
    let fn = fnCache.get(expr);
    if (!fn) {
      try {
        // eslint-disable-next-line no-new-func
        fn = new Function('$s', 'with($s){return (' + expr + ');}');
      } catch (e) {
        console.warn('[wxml] 表达式无法编译', expr, e);
        fn = () => '';
      }
      fnCache.set(expr, fn);
    }
    try { return fn(scope); } catch (e) { return undefined; }
  }

  function interp(value, scope) {
    if (typeof value !== 'string') return value;
    if (value.indexOf('{{') < 0) return value;
    const all = value.match(/\{\{[\s\S]+?\}\}/g);
    // 只有一个 {{ }} 且没有其他文字：保留原始类型（数字、布尔、数组）
    if (all && all.length === 1 && value.trim() === all[0]) return evalExpr(all[0].slice(2, -2), scope);
    return value.replace(/\{\{([\s\S]+?)\}\}/g, (_, e) => {
      const v = evalExpr(e, scope);
      return v == null ? '' : String(v);
    });
  }

  // ───────── 渲染为虚拟节点 ─────────
  function child(scope, extra) {
    const s = Object.create(scope);
    Object.assign(s, extra);
    return s;
  }

  function renderChildren(nodes, scope, ctx) {
    const out = [];
    let chainOpen = false;
    let chainMatched = false;
    for (const node of nodes) {
      if (node.tag === '#text') {
        out.push({ text: String(interp(node.text, scope) ?? '') });
        chainOpen = false;
        continue;
      }
      const a = node.attrs;
      if ('wx:for' in a) {
        let list = interp(a['wx:for'], scope);
        if (typeof list === 'number') list = Array.from({ length: list }, (_, k) => k);
        else if (typeof list === 'string') list = list.split('');
        else if (list && !Array.isArray(list) && typeof list === 'object') list = Object.values(list);
        if (!Array.isArray(list)) list = [];
        const itemName = a['wx:for-item'] || 'item';
        const indexName = a['wx:for-index'] || 'index';
        list.forEach((item, index) => {
          const s = child(scope, { [itemName]: item, [indexName]: index });
          if ('wx:if' in a && !interp(a['wx:if'], s)) return;
          const keyAttr = a['wx:key'];
          let key = index;
          if (keyAttr === '*this') key = String(item);
          else if (keyAttr && item && typeof item === 'object' && keyAttr in item) key = String(item[keyAttr]);
          renderNode(node, s, ctx, out, 'k' + key);
        });
        chainOpen = false;
        continue;
      }
      if ('wx:if' in a) {
        chainOpen = true;
        chainMatched = !!interp(a['wx:if'], scope);
        if (chainMatched) renderNode(node, scope, ctx, out);
        continue;
      }
      if ('wx:elif' in a) {
        if (chainOpen && !chainMatched && interp(a['wx:elif'], scope)) {
          chainMatched = true;
          renderNode(node, scope, ctx, out);
        }
        continue;
      }
      if ('wx:else' in a) {
        if (chainOpen && !chainMatched) renderNode(node, scope, ctx, out);
        chainOpen = false;
        continue;
      }
      chainOpen = false;
      renderNode(node, scope, ctx, out);
    }
    return out;
  }

  function camel(s) { return s.replace(/-([a-z])/g, (_, c) => c.toUpperCase()); }

  function renderNode(node, scope, ctx, out, key) {
    const a = node.attrs;
    if (node.tag === 'block') {
      out.push(...renderChildren(node.children, scope, ctx));
      return;
    }
    if (node.tag === 'slot') {
      out.push(...(ctx.slot || []));
      return;
    }
    const v = { tag: node.tag, attrs: {}, events: {}, dataset: {}, key, children: null };
    for (const name in a) {
      if (name.startsWith('wx:')) continue;
      const val = interp(a[name], scope);
      const em = name.match(/^(bind|catch|capture-bind|capture-catch):?(.+)$/);
      if (em) {
        v.events[em[2]] = { handler: String(val), catch: em[1].indexOf('catch') >= 0, owner: ctx.owner };
        continue;
      }
      if (name.startsWith('data-')) { v.dataset[camel(name.slice(5))] = val; continue; }
      v.attrs[name] = val;
    }
    const comp = ctx.components && ctx.components[node.tag];
    if (comp) {
      v.children = comp.render(v.attrs, ctx, renderChildren(node.children, scope, ctx));
      v.isComponent = true;
    } else {
      v.children = renderChildren(node.children, scope, ctx);
    }
    out.push(v);
  }

  // ───────── 虚拟节点 → DOM ─────────
  const rpxRe = /(-?\d*\.?\d+)rpx/g;
  const vhRe = /(-?\d*\.?\d+)vh\b/g;
  function cssRpx(css) { return String(css || '').replace(rpxRe, 'calc($1 * var(--rpx))').replace(vhRe, 'calc($1 * var(--vh))'); }

  const TAGS = {
    view: 'div', text: 'span', image: 'img', 'scroll-view': 'div', button: 'button', input: 'input', textarea: 'textarea',
    slider: 'input', canvas: 'canvas', video: 'div', swiper: 'div', 'swiper-item': 'div', label: 'label', navigator: 'a',
    'cover-view': 'div', 'cover-image': 'img', icon: 'span', form: 'form', progress: 'div',
  };

  function domTag(v) { return TAGS[v.tag] || 'div'; }

  function applyAttrs(el, v, old) {
    const at = v.attrs;
    const cls = ['wx-' + v.tag];
    if (at.class) cls.push(at.class);
    if (v.tag === 'image') cls.push('wx-image--' + String(at.mode || 'scaleToFill'));
    if (v.tag === 'scroll-view') cls.push(at['scroll-x'] ? 'wx-scroll-x' : 'wx-scroll-y');
    if (at.hidden === true || at.hidden === 'true') cls.push('wx-hidden');
    const className = cls.join(' ');
    if (el.__baseClass !== className) {
      el.__baseClass = className;
      el.className = className + (el.__hover ? ' ' + el.__hover : '');
    }
    const style = cssRpx(at.style || '');
    if (el.__style !== style) { el.__style = style; el.setAttribute('style', style); }
    if (at.id) el.id = at.id; else if (el.id) el.removeAttribute('id');
    if (v.tag === 'image' || v.tag === 'cover-image') {
      const src = window.__wxResolveSrc(at.src || '');
      if (el.__src !== src) {
        el.__src = src;
        if (src) el.src = src; else el.removeAttribute('src');
      }
    }
    if (v.tag === 'input' || v.tag === 'textarea') {
      if (at.placeholder != null) el.placeholder = at.placeholder;
      if (at.maxlength) el.maxLength = Number(at.maxlength);
      el.disabled = at.disabled === true || at.disabled === 'true';
      const val = at.value == null ? '' : String(at.value);
      if (document.activeElement !== el && el.value !== val) el.value = val;
      if (at.focus === true && !el.__focused) { el.__focused = true; setTimeout(() => el.focus(), 30); }
      if (!at.focus) el.__focused = false;
    }
    if (v.tag === 'slider') {
      el.type = 'range';
      el.min = at.min == null ? 0 : at.min;
      el.max = at.max == null ? 100 : at.max;
      el.step = at.step == null ? 1 : at.step;
      if (document.activeElement !== el) el.value = at.value == null ? 0 : at.value;
      if (at.activeColor) el.style.accentColor = at.activeColor;
    }
    if (v.tag === 'button') {
      el.type = 'button';
      el.disabled = at.disabled === true || at.disabled === 'true';
      el.__openType = at['open-type'] || '';
    }
    if (v.tag === 'video') {
      const src = String(at.src || '');
      if (el.__src !== src) { el.__src = src; window.__wxVideo(el, src); }
    }
    if (v.tag === 'checkbox') {
      el.__checked = at.checked === true || at.checked === 'true';
      el.__value = at.value == null ? '' : String(at.value);
      el.classList.toggle('wx-checkbox--checked', el.__checked);
      if (at.color) el.style.setProperty('--wx-check', at.color);
    }
    if (at.role) el.setAttribute('role', at.role);
    if (at['aria-label']) el.setAttribute('aria-label', at['aria-label']);
    el.__hoverClass = at['hover-class'] && at['hover-class'] !== 'none' ? at['hover-class'] : '';
    el.__v = v;
  }

  const DOM_EVENTS = {
    tap: 'click', longpress: 'contextmenu', input: 'input', blur: 'blur', focus: 'focus', confirm: 'keydown',
    change: 'change', changing: 'input', load: 'load', error: 'error',
  };

  function ensureListeners(el) {
    if (el.__wired) return;
    el.__wired = true;
    const fire = (type, domEvent, detail) => {
      const v = el.__v;
      if (!v || !v.events[type]) return false;
      const ev = v.events[type];
      const evt = {
        type,
        timeStamp: Date.now(),
        target: { id: el.id, dataset: v.dataset },
        currentTarget: { id: el.id, dataset: v.dataset },
        detail: detail || {},
        touches: [], changedTouches: [],
      };
      if (ev.catch && domEvent) domEvent.stopPropagation();
      window.__wxDispatch(ev.owner, ev.handler, evt);
      return true;
    };
    const valueDetail = () => ({ value: el.__v && el.__v.tag === 'slider' ? Number(el.value) : el.value });
    el.addEventListener('click', (e) => {
      // label / checkbox：切换勾选，并让外层 checkbox-group 派发 change
      if (el.__v && (el.__v.tag === 'label' || el.__v.tag === 'checkbox') && !e.__wxChecked) {
        e.__wxChecked = true;
        const box = el.__v.tag === 'checkbox' ? el : el.querySelector('.wx-checkbox');
        const group = el.closest('.wx-checkbox-group');
        if (box && group) {
          box.__checked = !box.__checked;
          box.classList.toggle('wx-checkbox--checked', box.__checked);
          const value = [...group.querySelectorAll('.wx-checkbox')].filter((b) => b.__checked).map((b) => b.__value);
          group.__fireChange && group.__fireChange(value);
        }
      }
      if (el.__v && el.__v.tag === 'button' && el.__openType && !el.disabled) {
        window.__wxOpenType(el.__v.events.tap ? el.__v.events.tap.owner : null, el.__openType, el);
      }
      fire('tap', e);
    });
    el.addEventListener('pointerdown', (e) => {
      if (el.__hoverClass) { el.__hover = el.__hoverClass; el.className = el.__baseClass + ' ' + el.__hover; }
      if (el.__v && (el.__v.events.touchstart)) {
        try { el.setPointerCapture(e.pointerId); } catch (err) { /* noop */ }
        e.preventDefault();
        fire('touchstart', e);
      }
    });
    const up = (type) => (e) => {
      if (el.__hover) { el.__hover = ''; el.className = el.__baseClass; }
      if (el.__v && el.__v.events[type]) fire(type, e);
    };
    el.addEventListener('pointerup', up('touchend'));
    el.addEventListener('pointercancel', up('touchcancel'));
    el.addEventListener('pointerleave', () => { if (el.__hover) { el.__hover = ''; el.className = el.__baseClass; } });
    el.addEventListener('input', (e) => { fire('input', e, valueDetail()); fire('changing', e, valueDetail()); });
    el.addEventListener('change', (e) => fire('change', e, valueDetail()));
    el.__fireChange = (value) => fire('change', null, { value });
    el.addEventListener('blur', (e) => fire('blur', e, valueDetail()));
    el.addEventListener('focus', (e) => fire('focus', e, valueDetail()));
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') fire('confirm', e, valueDetail()); });
    el.addEventListener('load', (e) => fire('load', e, { width: el.naturalWidth, height: el.naturalHeight }));
    el.addEventListener('error', (e) => fire('error', e, { errMsg: 'image load error' }));
  }

  function create(v) {
    if (v.text != null) return document.createTextNode(v.text);
    const el = document.createElement(domTag(v));
    applyAttrs(el, v);
    ensureListeners(el);
    if (v.tag !== 'video' && v.tag !== 'canvas') for (const c of v.children || []) el.appendChild(create(c));
    return el;
  }

  function same(a, b) {
    if (a.text != null || b.text != null) return a.text != null && b.text != null;
    return a.tag === b.tag && a.key === b.key;
  }

  function patchChildren(el, oldC, newC) {
    const max = Math.max(oldC.length, newC.length);
    for (let i = 0; i < max; i++) {
      const o = oldC[i];
      const nv = newC[i];
      const dom = el.childNodes[i];
      if (!o) { el.appendChild(create(nv)); continue; }
      if (!nv) { continue; }
      if (!dom) { el.appendChild(create(nv)); continue; }
      if (!same(o, nv)) { el.replaceChild(create(nv), dom); continue; }
      if (nv.text != null) { if (dom.nodeValue !== nv.text) dom.nodeValue = nv.text; continue; }
      applyAttrs(dom, nv, o);
      if (nv.tag !== 'video' && nv.tag !== 'canvas') patchChildren(dom, o.children || [], nv.children || []);
    }
    while (el.childNodes.length > newC.length) el.removeChild(el.lastChild);
  }

  window.WXML = { parse, renderChildren, patchChildren, create, cssRpx, interp };
})();
