(() => {
  'use strict';

  const repo = 'Kaustubhdalvi/Kaustubhdalvi';
  const site = 'https://kaustubhdalvi.github.io/Kaustubhdalvi/';
  const editions = new Map([
    ['first-biscuit', 'First Biscuit'],
    ['bowl-for-two', 'A Bowl for Two'],
    ['last-light', 'Last Light']
  ]);
  const digestFormat = /^[0-9a-f]{64}$/;
  const handleFormat = /^@[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;
  const get = id => document.getElementById(id);
  let request = 0;
  let shown;

  class MissingFile extends Error {}
  class MissingAccount extends Error {}
  class InvalidStamp extends Error {}

  async function published(path, read) {
    const failures = [];
    // A newly confirmed claim can reach main before the Pages deployment.
    for (const url of [path, 'https://raw.githubusercontent.com/' + repo + '/main/docs/' + path]) {
      try {
        const response = await fetch(url, { cache: 'no-cache' });
        if (response.status === 404) throw new MissingFile();
        if (!response.ok) throw new Error('Repository unavailable');
        return await read(response);
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.every(error => error instanceof MissingFile)) throw new MissingFile();
    throw failures.find(error => error instanceof InvalidStamp) || new Error('Repository unavailable');
  }

  function stampTarget(query, goldOnly) {
    const match = /^(YARD-STAMP-|YARD-GOLD-|#)?([1-9]\d{0,15})$/i.exec(query.trim());
    if (!match) return null;
    const number = Number(match[2]);
    const prefix = match[1]?.toUpperCase();
    if (!Number.isSafeInteger(number) || (goldOnly && prefix && prefix !== 'YARD-GOLD-')) return null;
    const golden = goldOnly || prefix === 'YARD-GOLD-';
    return {
      number, golden,
      serial: (golden ? 'YARD-GOLD-' : 'YARD-STAMP-') + number,
      base: (golden ? 'stamps/golden/' : 'stamps/issued/') + number,
      query: (golden ? 'gold=' : 'claim=') + number
    };
  }

  function currentLogin(account) {
    return typeof account?.login === 'string' && handleFormat.test('@' + account.login) ? account.login : null;
  }

  async function goldenForHandle(handle) {
    const response = await fetch('https://api.github.com/users/' + encodeURIComponent(handle.slice(1)), { cache: 'no-cache' });
    if (response.status === 404) throw new MissingAccount();
    if (!response.ok) throw new Error('GitHub account lookup unavailable');
    const account = await response.json();
    if (!Number.isSafeInteger(account?.id) || account.id < 1) throw new Error('Invalid GitHub account response');
    const target = stampTarget(String(account.id), true);
    target.currentLogin = currentLogin(account) || handle.slice(1);
    return target;
  }

  async function readRecord(response, target) {
    let record;
    try {
      record = await response.json();
    } catch {
      throw new InvalidStamp();
    }
    if (!record || record.serial !== target.serial || record.issuer !== '@Kaustubhdalvi' ||
        typeof record.holder !== 'string' || !handleFormat.test(record.holder) ||
        typeof record.issuedAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(record.issuedAt) ||
        !Number.isFinite(Date.parse(record.issuedAt)) ||
        ![record.artSHA256, record.svgSHA256, record.backSHA256].every(hash => typeof hash === 'string' && digestFormat.test(hash))) {
      throw new InvalidStamp();
    }
    if (target.golden) {
      if (record.format !== 'yard.golden-stamp.v1' || record.edition !== 'golden-bowl' || record.holderId !== target.number) {
        throw new InvalidStamp();
      }
    } else if (record.format !== 'yard.stamp.v1' || !editions.has(record.edition) || record.claim !== target.number ||
        typeof record.holderId !== 'string' || !record.holderId || record.holderId.length > 256 || /\s/.test(record.holderId)) {
      throw new InvalidStamp();
    }
    return record;
  }

  async function checkedImage(path, expected) {
    try {
      return await published(path, async response => {
        const bytes = await response.arrayBuffer();
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
        const hex = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
        if (hex !== expected) throw new InvalidStamp();
        return new Blob([bytes], { type: 'image/svg+xml' });
      });
    } catch (error) {
      // A record can arrive before its corresponding images are available.
      if (error instanceof MissingFile) throw new Error('Images unavailable');
      throw error;
    }
  }

  function reset() {
    request++;
    get('stamp').hidden = true;
    get('status').textContent = '';
    get('copy-status').textContent = '';
    get('manual-copy').hidden = true;
    get('clipboard-text').value = '';
    if (shown) {
      for (const face of ['front', 'back']) {
        get(face + '-art').removeAttribute('src');
        get('download-' + face).removeAttribute('href');
        URL.revokeObjectURL(shown[face]);
      }
    }
    shown = null;
  }

  function turn(back) {
    get('stamp-front').hidden = back;
    get('stamp-back').hidden = !back;
    get('flip').textContent = back ? 'See front' : 'See reverse';
  }

  async function resolveGoldenHolder(card) {
    try {
      const response = await fetch('https://api.github.com/user/' + card.record.holderId, { cache: 'no-cache' });
      if (!response.ok) return;
      const account = await response.json();
      const login = currentLogin(account);
      if (shown !== card || account?.id !== card.record.holderId || !login) return;
      card.holderProfile = 'https://github.com/' + login;
      get('holder').href = card.holderProfile;
      get('holder').title = 'Open the holder’s GitHub profile';
    } catch {
      // The verified award is a durable attribution link even when GitHub is unreachable.
    }
  }

  function show(record, target, images) {
    const title = target.golden ? 'Cocoa’s Golden Bowl' : editions.get(record.edition);
    const permalink = site + 'bowl-stamp.html?' + target.query;
    // The printed handle is historical. A Golden Bowl is bound to its stable account ID.
    const login = target.golden ? target.currentLogin : record.holder.slice(1);
    const holderProfile = login ? 'https://github.com/' + login : permalink;
    shown = { record, title, permalink, base: target.base, holderProfile };
    for (const [index, face] of ['front', 'back'].entries()) {
      shown[face] = URL.createObjectURL(images[index]);
      const img = get(face + '-art');
      img.src = shown[face];
      img.alt = title + (index ? ', reverse' : ', front') + '. Issued to ' + record.holder + ' by ' + record.issuer + '. ' + record.serial + '.';
      const download = get('download-' + face);
      download.href = shown[face];
      download.download = record.serial + '-' + face + '.svg';
    }
    get('holder').href = holderProfile;
    get('holder').textContent = record.holder;
    get('holder').title = login ? 'Open the holder’s GitHub profile' : 'Open this account’s verified award';
    get('issuer').href = 'https://github.com/' + record.issuer.slice(1);
    get('issuer').textContent = record.issuer;
    get('stamp-title').textContent = title;
    get('serial').textContent = record.serial;
    get('serial').href = target.golden ? permalink : 'https://github.com/' + repo + '/issues/' + record.claim;
    get('serial').title = target.golden ? 'Open the official stamp link' : 'Open the public GitHub claim';
    get('registry-link').href = 'https://github.com/' + repo + '/blob/main/docs/' + target.base + '.json';
    get('issued-at').dateTime = record.issuedAt;
    get('issued-at').textContent = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(record.issuedAt));
    turn(false);
    get('stamp').hidden = false;
    get('status').textContent = 'Verified. Both sides match the published stamp record.';
    if (target.golden && !login) void resolveGoldenHolder(shown);
  }

  async function lookup(query, goldOnly) {
    reset();
    const current = request;
    const value = query.trim();
    const handle = value.startsWith('@') && handleFormat.test(value) ? value : null;
    let target = stampTarget(value, goldOnly);
    if (!handle && !target) {
      get('status').textContent = 'Enter a stamp serial, a numeric stamp claim, or a GitHub @username.';
      return;
    }
    get('status').textContent = handle ? 'Checking the GitHub account…' : 'Checking the registry and both sides of the stamp…';
    try {
      if (!window.crypto?.subtle) throw new Error('Web Crypto unavailable');
      if (handle) target = await goldenForHandle(handle);
      if (current !== request) return;
      const base = target.base;
      const record = await published(base + '.json', response => readRecord(response, target));
      if (current !== request) return;
      const images = await Promise.all([checkedImage(base + '.svg', record.svgSHA256), checkedImage(base + '-back.svg', record.backSHA256)]);
      if (current !== request) return;
      show(record, target, images);
      const canonical = new URL(location.href);
      canonical.search = target.query;
      canonical.hash = '';
      history.replaceState(null, '', canonical);
    } catch (error) {
      if (current !== request) return;
      if (error instanceof MissingAccount) {
        get('status').textContent = 'That GitHub username could not be found. You can also use the serial printed on your stamp.';
      } else if (error instanceof MissingFile) {
        get('status').textContent = target.golden ? 'No Golden Bowl has been issued for this GitHub account yet.' :
          'No stamp has been issued for claim #' + target.number + ' yet.';
      } else if (error instanceof InvalidStamp) {
        get('status').textContent = 'Stamp not verified. The public record or its artwork did not pass verification.';
      } else {
        get('status').textContent = 'Verification is unavailable right now. Try this lookup again.';
      }
    }
  }

  function snippet(card) {
    const { record, title, base, permalink, holderProfile } = card;
    // A README may outlive the account's current username.
    const holderLink = record.format === 'yard.golden-stamp.v1' ? permalink : holderProfile;
    return [
      '<a href="' + permalink + '"><img src="' + site + base + '.svg" width="220" alt="' + title + ', issued to ' + record.holder + '."></a>',
      '',
      'Issued to [' + record.holder + '](' + holderLink + ') · From [' + record.issuer +
        '](https://github.com/' + record.issuer.slice(1) + ') · [' + record.serial + '](' + permalink + ')',
      '', '<details>', '<summary>Turn the stamp over</summary>', '',
      '<a href="' + permalink + '"><img src="' + site + base + '-back.svg" width="220" alt="Reverse of ' + title + ', ' + record.serial + '."></a>',
      '', '</details>'
    ].join('\n');
  }

  async function copy(forGitHub) {
    const card = shown;
    if (!card) return;
    const text = forGitHub ? snippet(card) : card.permalink;
    get('manual-copy').hidden = true;
    try {
      await navigator.clipboard.writeText(text);
      if (shown === card) get('copy-status').textContent = forGitHub ? 'Copied. Paste the stamp into your GitHub profile README.' : 'Stamp link copied.';
    } catch {
      if (shown !== card) return;
      get('manual-copy').hidden = false;
      get('copy-label').textContent = forGitHub ? 'Copy this into your GitHub profile README' : 'Copy this stamp link';
      get('clipboard-text').value = text;
      get('clipboard-text').focus();
      get('clipboard-text').select();
      get('copy-status').textContent = 'The text is selected for copying.';
    }
  }

  get('claim').addEventListener('input', reset);
  get('flip').addEventListener('click', () => turn(get('stamp-back').hidden));
  get('copy-readme').addEventListener('click', () => copy(true));
  get('copy-link').addEventListener('click', () => copy(false));
  const params = new URLSearchParams(location.search);
  const identifiers = ['gold', 'claim', 'lookup'].filter(name => params.has(name));
  const goldOnly = identifiers[0] === 'gold';
  const query = identifiers.length ? params.get(identifiers[0]) : null;
  if (identifiers.length > 1) {
    get('status').textContent = 'Enter one stamp serial, GitHub username or claim number at a time.';
  } else if (query !== null) {
    // Keep the account-based lookup when a visitor resubmits the form.
    get('claim').value = goldOnly && /^[1-9]\d*$/.test(query) ? 'YARD-GOLD-' + query : query;
    lookup(query, goldOnly);
  }
})();
