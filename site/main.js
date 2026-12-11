/* dummyPlane launch site: copy buttons, direct downloads from the latest release, the nav's Docs panel
   and phone menu, the demo's play button, and the pause buttons of the two looping panels.
   The page reads whole without it. */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');

  // The hero's command is the one-line install for this computer: PowerShell's by default, Terminal's on a Mac.
  const onMac = /mac/i.test((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '');
  const heroCmd = $('#cmd-hero');
  const macCmd = $('#cmd-sh');
  if (onMac && heroCmd && macCmd) {
    heroCmd.textContent = macCmd.textContent;
    heroCmd.previousElementSibling.textContent = '$';
  }

  // Copy buttons: the glyph turns to a check for 1.6 s, and a status line says it for screen readers.
  const status = $('#copy-status');
  const copyText = async (text) => {
    try { await navigator.clipboard.writeText(text); return true; } catch {
      const t = document.createElement('textarea');
      t.value = text; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;opacity:0';
      document.body.append(t); t.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch { ok = false; }
      t.remove(); return ok;
    }
  };
  $$('[data-copy]').forEach((btn) => {
    const use = $('use', btn);
    let timer;
    btn.addEventListener('click', async () => {
      const src = document.getElementById(btn.dataset.copy);
      if (!src) return;
      const ok = await copyText(src.textContent.trim());
      if (status) status.textContent = ok ? 'Command copied' : 'Could not copy: select the command and copy it by hand';
      if (!ok) return;
      btn.classList.add('is-done'); use.setAttribute('href', '#i-check');
      clearTimeout(timer);
      timer = setTimeout(() => { btn.classList.remove('is-done'); use.setAttribute('href', '#i-copy'); }, 1600);
    });
  });

  // Direct downloads: the latest release's installers, else the buttons keep the releases page.
  fetch('https://api.github.com/repos/MullaAhmed/dummyPlane/releases/latest', { headers: { Accept: 'application/vnd.github+json' } })
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
    .then((rel) => {
      const pick = { win: /_x64-setup\.exe$/, mac: /_aarch64\.dmg$/ };
      for (const [key, re] of Object.entries(pick)) {
        const asset = (rel.assets || []).find((a) => re.test(a.name));
        if (!asset) continue;
        $$(`[data-dl="${key}"]`).forEach((a) => { a.href = asset.browser_download_url; });
        $$(`[data-asset="${key}"]`).forEach((c) => { c.textContent = asset.name; });
      }
    })
    .catch(() => { /* the links already point at the latest release's page */ });

  // Nav: the Docs panel opens on a click, or after 150 ms of hover with a fine pointer; Escape closes it.
  const nav = $('#nav');
  const drop = $('.nav__drop');
  const item = drop && drop.closest('.nav__item');
  const setDrop = (open) => drop && drop.setAttribute('aria-expanded', String(open));
  if (drop) {
    // A click right after the hover opened the panel keeps it open (the pointer meant to open it, not to close it).
    let byHover = false;
    drop.addEventListener('click', () => {
      if (byHover) { byHover = false; setDrop(true); return; }
      setDrop(drop.getAttribute('aria-expanded') !== 'true');
    });
    const fine = matchMedia('(hover: hover) and (pointer: fine)');
    let intent;
    item.addEventListener('pointerenter', () => {
      if (fine.matches && innerWidth >= 1024) intent = setTimeout(() => { byHover = drop.getAttribute('aria-expanded') !== 'true'; setDrop(true); }, 150);
    });
    item.addEventListener('pointerleave', () => { clearTimeout(intent); byHover = false; if (fine.matches && innerWidth >= 1024) setDrop(false); });
    document.addEventListener('click', (e) => { if (!item.contains(e.target)) setDrop(false); });
    item.addEventListener('focusout', (e) => { if (!item.contains(e.relatedTarget)) setDrop(false); });
  }

  // The phone and tablet menu: a full-screen sheet that closes on any link.
  const toggle = $('.nav__toggle');
  const setMenu = (open) => {
    nav.classList.toggle('is-open', open);
    document.documentElement.classList.toggle('nav-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close the menu' : 'Menu');
  };
  toggle.addEventListener('click', () => setMenu(!nav.classList.contains('is-open')));
  $$('#menu a').forEach((a) => a.addEventListener('click', () => setMenu(false)));
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (drop && drop.getAttribute('aria-expanded') === 'true') { setDrop(false); drop.focus(); }
    if (nav.classList.contains('is-open')) { setMenu(false); toggle.focus(); }
  });
  addEventListener('resize', () => { if (innerWidth >= 1024 && nav.classList.contains('is-open')) setMenu(false); });

  // The demo: the play link opens the recording full screen, with its controls (without script it opens the file).
  const video = $('.hero__video');
  const play = $('.play');
  if (video && play) {
    const rest = () => { video.pause(); video.controls = false; };
    play.addEventListener('click', (e) => {
      e.preventDefault();
      video.controls = true;
      if (video.requestFullscreen) video.requestFullscreen().catch(() => {});
      else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
      video.play().catch(() => { location.href = play.href; });
    });
    document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) rest(); });
    video.addEventListener('webkitendfullscreen', rest);
    video.addEventListener('ended', () => { if (document.fullscreenElement === video) document.exitFullscreen().catch(() => {}); });
  }

  // Looping panels: a pause button each; the pointer or the keyboard entering a panel restarts its loop.
  $$('.loop-pause').forEach((btn) => {
    const host = btn.parentElement;
    btn.addEventListener('click', () => {
      const paused = host.classList.toggle('is-paused');
      btn.setAttribute('aria-label', paused ? 'Play' : 'Pause');
      btn.innerHTML = paused
        ? '<svg viewBox="0 0 14 14" width="14" height="14" aria-hidden="true"><path d="M4 2l8 5-8 5z" fill="currentColor"/></svg>'
        : '<svg viewBox="0 0 14 14" width="14" height="14" aria-hidden="true"><path d="M3 2h3v10H3zM8 2h3v10H8z" fill="currentColor"/></svg>';
    });
    const card = host.closest('.card') || host;
    let since = performance.now();
    const restart = () => {
      if (reduced.matches || host.classList.contains('is-paused') || performance.now() - since < 800) return;
      since = performance.now();
      host.getAnimations({ subtree: true }).forEach((a) => { a.currentTime = 0; });
    };
    card.addEventListener('pointerenter', restart);
    card.addEventListener('focusin', restart);
  });
})();
