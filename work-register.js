// Delat arbetsregister. Tidigare namn hör till samma arbete även efter namnbyte.
(function(g) {
  'use strict';
  const {esc,dialog} = BasData;
  const defaults = [
    ['ny','Nysättning räcke','#1769d2'],['riv','Rivning räcke','#d7261e'],
    ['utb','Utbyte räcke','#f2b705'],['hylla','Hylla','#b8895a'],['annat','Annat','#c026d3']
  ].map(([id,name,color]) => ({id,name,color,unit:'m',account:'',active:true,aliases:[]}));
  const key = s => String(s || '').trim().toLocaleLowerCase('sv-SE');
  const scope = c => 'work:1:' + (c?.url || 'local');
  const same = c => c && c.url===Ark.conn()?.url && c.key===Ark.conn()?.key;
  const valid = s => typeof s === 'string' && s && s.length<=48 && !/^[=@-]|[+;·|<>→\x00-\x1f]/.test(s) && key(s)!=='utan arbete';
  function validate(items) {
    if (!Array.isArray(items) || !items.length || items.length>50 || !items.some(x=>x.active)) throw Error('Ha minst ett aktivt arbete och högst 50 arbeten i registret.');
    const seen = new Map(), ids = new Set();
    for (const x of items) {
      if (!/^[\w-]{1,36}$/.test(x.id) || ids.has(x.id) || !/^#[0-9a-f]{6}$/i.test(x.color) || !['m','st'].includes(x.unit) || !Array.isArray(x.aliases) || typeof x.active!=='boolean') throw Error('Kontrollera arbetets färg, enhet och ID.');
      ids.add(x.id);
      if (typeof x.account!=='string' || x.account.length>120 || /^[=+@-]/.test(x.account)) throw Error('Kontrollera kontot för '+x.name+'.');
      for (const s of [x.name,...x.aliases]) {
        if (!valid(s)) throw Error('Ange ett kort arbetsnamn utan specialtecken, högst 48 tecken.');
        if (seen.has(key(s)) && seen.get(key(s))!==x.id) throw Error('Namnet ”'+s+'” används redan, nu eller tidigare.');
        seen.set(key(s),x.id);
      }
    }
    return items;
  }
  function prepare(before,list) {
    return validate(list.map(x=>{
      const old = before.find(o=>o.id===x.id);
      const name = x.name.trim(), aliases = new Set(old?.aliases || []);
      if (old && old.name!==name) aliases.add(old.name);
      aliases.delete(name);
      return {...x,name,aliases:[...aliases],unit:old?.unit || x.unit};
    }));
  }
  let current, entries, revision, index, changed = ()=>{}, generation = 0;
  function set(items,rev) {
    entries = validate(items);
    revision = rev;
    index = new Map();
    for (const x of entries) for (const a of [x.name,...x.aliases]) index.set(key(a),x);
  }
  function restore() {
    current = scope(Ark.conn());
    const saved = Ark.LS.get(current,null);
    try { set(saved.items,saved.rev); } catch { set(defaults,0); }
  }
  restore();
  const lookup = name => index.get(key(name));
  const names = () => entries.filter(x=>x.active).map(x=>x.name);
  const known = () => entries.flatMap(x=>[x.name,...x.aliases]).sort((a,b)=>b.length-a.length);
  const piece = a => lookup(a)?.unit==='st';
  const account = list => {
    const set = new Set(list.map(a => lookup(a)?.account));
    return set.size===1 ? [...set][0] || '' : '';
  };
  function accept(c,j) {
    if (!same(c) || j?.registerVersion!==1 || !Number.isInteger(j.rev) || j.rev<0 || (j.rev && !Array.isArray(j.items))) throw Error('Kopplingen stöder inte delat arbetsregister.');
    const before = entries;
    set(j.items || defaults,j.rev);
    const cached = Ark.LS.set(scope(c),{items:entries,rev:revision});
    if (JSON.stringify(before)!==JSON.stringify(entries)) changed();
    return cached;
  }
  async function refresh() {
    const c = Ark.conn(), n = ++generation;
    if (scope(c)!==current) { restore(); changed(); }
    if (!c || navigator.onLine===false) throw Error('Visar sparade arbeten. Anslut till arket för att redigera.');
    const j = await Ark.get('arbetsregister',c);
    if (n!==generation || !same(c)) throw Error('Kopplingen ändrades. Läs in registret igen.');
    accept(c,j);
    return {c,rev:j.rev};
  }
  async function save(auth, items) {
    const {c,rev} = auth;
    validate(items);
    if (!same(c) || revision!==rev) throw Error('Arbetsregistret har ändrats. Läs in det igen.');
    // Kontrollera funktionen före POST. Äldre skript tolkar okända åtgärder som nya punkter.
    const check = await Ark.get('arbetsregister',c);
    if (!same(c) || check?.registerVersion!==1 || check.rev!==rev) throw Error('Kopplingen eller registret ändrades. Läs in det igen.');
    ++generation;
    const controller = new AbortController(), timer = setTimeout(()=>controller.abort(),30000);
    try {
      const r = await fetch(c.url,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},signal:controller.signal,
        body:JSON.stringify({key:c.key,action:'arbetsregister',rev,items})});
      const j = await r.json();
      if (!j.ok || j.rev<=rev) throw Error(j.fel || 'Det gick inte att spara. Läs in registret igen.');
      ++generation;
      return accept(c,j);
    } finally { clearTimeout(timer); }
  }
  function open() {
    const d = dialog('Arbetsregister','Inställningar · Inventering',`<div class="bd-scroll"><p class="bd-note">Ordningen styr knapparna i Gatuvy. Tidigare mätningar finns kvar när ett arbete byter namn eller döljs.</p>
      <div class="wr-items"></div><button class="wr-add">＋ Lägg till arbete</button></div>
      <footer><small class="wr-status" role="status"></small><div><button class="wr-read">Läs in igen</button><button class="bd-go">Spara för alla</button></div></footer>`);
    const $ = sel => d.querySelector(sel);
    const status = $('.wr-status'), add = $('.wr-add'), submit = $('.bd-go'), reload = $('.wr-read'), rows = $('.wr-items');
    let auth, list, original, dirty = false, busy = false;
    function protect() {
      status.toggleAttribute('data-loading', busy);
      d.locked = busy || dirty;
      $('.bd-close').disabled = busy;
      submit.disabled = !auth || busy || !dirty;
      add.disabled = !auth || busy || list?.length>=50;
      reload.disabled = busy;
    }
    function edit() { dirty = true; status.textContent = 'Osparade ändringar · gäller alla som är kopplade till arket'; protect(); }
    function render(expand=-1) {
      const accounts = (Ark.LS.get('konton',[]) || []).filter(a=>!/^[-+=@]/.test(a) && a.length<=120);
      rows.innerHTML = list.map((x,i) => {
        const exists = original.some(a=>a.id===x.id);
        return `<details ${i===expand?'open':''}><summary><i style="background:${x.color}"></i><b>${esc(x.name || 'Nytt arbete')}</b><small>${x.active ? x.unit : 'Dolt'}</small></summary>
        <fieldset ${!auth || busy?'disabled':''}>
        <label>Namn<input data-field="name" maxlength="48" value="${esc(x.name)}"></label>
        <div class="wr-pair"><label>Färg<input data-field="color" type="color" value="${x.color}"></label>
        <label>Enhet<select data-field="unit" ${exists?'disabled':''}><option value="m">Meter</option><option value="st" ${x.unit==='st'?'selected':''}>Styck</option></select></label></div>
        <label>Konto<select data-field="account"><option value="">Inget förval</option>${[...new Set([x.account,...accounts])].filter(Boolean).map(a=>`<option ${a===x.account?'selected':''}>${esc(a)}</option>`).join('')}</select></label>
        <label class="wr-check"><input type="checkbox" data-field="active" ${x.active?'checked':''}> Visa vid ny inventering</label>
        <div class="wr-pair"><button data-move="-1" ${!i?'disabled':''}>↑ Upp</button><button data-move="1" ${i===list.length-1?'disabled':''}>↓ Ned</button>
        ${exists?'':'<button data-remove>Ta bort</button>'}</div>
        ${x.aliases.length?'<small>Tidigare namn · '+x.aliases.map(esc).join(', ')+'</small>':''}
        </fieldset></details>`;
      }).join('');
      rows.querySelectorAll('details').forEach((el,i) => {
        const x = list[i];
        for (const control of el.querySelectorAll('[data-field]')) control.oninput = () => {
          x[control.dataset.field] = control.type==='checkbox' ? control.checked : control.value;
          el.querySelector('summary b').textContent = x.name || 'Nytt arbete';
          el.querySelector('summary i').style.background = x.color;
          el.querySelector('summary small').textContent = x.active ? x.unit : 'Dolt';
          edit();
        };
        for (const b of el.querySelectorAll('[data-move]')) b.onclick = () => {
          const n = i+Number(b.dataset.move);
          list.splice(i,1); list.splice(n,0,x); edit(); render(n);
        };
        const remove = el.querySelector('[data-remove]');
        if (remove) remove.onclick = () => { list.splice(i,1); edit(); render(); };
      });
      if (expand>=0) rows.children[expand]?.scrollIntoView({block:'nearest'});
      protect();
    }
    const discard = () => !dirty || confirm('Kasta osparade ändringar i arbetsregistret?');
    $('.bd-close').onclick = () => { if (!busy && discard()) d.close(); };
    d.oncancel = e => { if (busy || !discard()) e.preventDefault(); };
    add.onclick = () => {
      list.push({id:crypto.randomUUID(),name:'',color:'#385ca4',account:'',unit:'m',active:true,aliases:[]});
      edit(); render(list.length-1); rows.lastElementChild.querySelector('input').focus();
    };
    reload.onclick = async () => {
      if (!discard()) return;
      dirty = false; busy = true; auth = null; protect();
      status.textContent = 'Läser delat register …';
      original = entries; list = original.map(x=>({...x})); render();
      try { auth = await refresh(); status.textContent = 'Delat register · version '+auth.rev; }
      catch(e) { status.textContent = e.message; }
      busy = false;
      original = entries; list = original.map(x=>({...x})); render();
    };
    submit.onclick = async () => {
      busy = true; protect(); rows.querySelectorAll('fieldset').forEach(x=>x.disabled=true);
      status.textContent = 'Sparar för alla …';
      try {
        const cached = await save(auth,prepare(original,list));
        auth.rev = revision; dirty = false;
        original = entries; list = original.map(x=>({...x}));
        status.textContent = cached ? 'Sparat för alla · version '+revision : 'Sparat för alla. Enhetens lagring är full.';
      } catch(e) { status.textContent = e.message; }
      busy = false; render();
    };
    reload.onclick();
  }
  function init(fn) {
    changed = fn;
    const sync = () => refresh().catch(()=>{});
    sync();
    g.addEventListener('online',sync);
    let at = Date.now();
    document.addEventListener('visibilitychange',()=>{
      if (!document.hidden && Date.now()-at > 60000 && !document.querySelector('.wr-items')) { at = Date.now(); sync(); }
    });
  }
  g.WorkRegister = { init, open, known, names, lookup, account, piece, refresh, validate, prepare, save };
})(window);
