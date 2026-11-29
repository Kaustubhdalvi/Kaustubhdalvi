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
  const get = id => document.getElementById(id);
  let request = 0;
  let shown;

  class MissingFile extends Error {}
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

  function parseClaim(query) {
    const match = /^(?:YARD-STAMP-|#)?([1-9]\d{0,15})$/i.exec(query.trim());
    return match && Number.isSafeInteger(Number(match[1])) ? Number(match[1]) : null;
  }

  async function readRecord(response, number) {
    let record;
    try {
      record = await response.json();
    } catch {
      throw new InvalidStamp();
    }
    if (record?.format !== 'yard.stamp.v1' || record.claim !== number || record.serial !== 'YARD-STAMP-' + number ||
        !editions.has(record.edition) || record.issuer !== '@Kaustubhdalvi' ||
        typeof record.holder !== 'string' || !/^@[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(record.holder) ||
        typeof record.holderId !== 'string' || !record.holderId || record.holderId.length > 256 || /\s/.test(record.holderId) ||
        typeof record.issuedAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(record.issuedAt) ||
        !Number.isFinite(Date.parse(record.issuedAt)) ||
        ![record.artSHA256, record.svgSHA256, record.backSHA256].every(hash => typeof hash === 'string' && digestFormat.test(hash))) {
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

  function show(record, base, images) {
    const title = editions.get(record.edition);
    const permalink = site + 'bowl-stamp.html?claim=' + record.claim;
    shown = { record, title, permalink, base };
    for (const [index, face] of ['front', 'back'].entries()) {
      shown[face] = URL.createObjectURL(images[index]);
      const img = get(face + '-art');
      img.src = shown[face];
      img.alt = title + (index ? ', reverse' : ', front') + '. Issued to ' + record.holder + ' by ' + record.issuer + '. ' + record.serial + '.';
      const download = get('download-' + face);
      download.href = shown[face];
      download.download = record.serial + '-' + face + '.svg';
    }
    for (const field of ['holder', 'issuer']) {
      get(field).href = 'https://github.com/' + record[field].slice(1);
      get(field).textContent = record[field];
    }
    get('stamp-title').textContent = title;
    get('serial').textContent = record.serial;
    get('serial').href = 'https://github.com/' + repo + '/issues/' + record.claim;
    get('registry-link').href = 'https://github.com/' + repo + '/blob/main/docs/' + base + '.json';
    get('issued-at').dateTime = record.issuedAt;
    get('issued-at').textContent = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(record.issuedAt));
    turn(false);
    get('stamp').hidden = false;
    get('status').textContent = 'Verified. Both sides match the published stamp record.';
  }

  async function lookup(query) {
    reset();
    const current = request;
    const number = parseClaim(query);
    if (!number) {
      get('status').textContent = 'Enter a complete serial such as YARD-STAMP-123, or a claim number such as 123.';
      return;
    }
    const base = 'stamps/issued/' + number;
    get('status').textContent = 'Checking the issue record and both sides of the stamp…';
    try {
      if (!window.crypto?.subtle) throw new Error('Web Crypto unavailable');
      const record = await published(base + '.json', response => readRecord(response, number));
      if (current !== request) return;
      const images = await Promise.all([checkedImage(base + '.svg', record.svgSHA256), checkedImage(base + '-back.svg', record.backSHA256)]);
      if (current !== request) return;
      show(record, base, images);
      const canonical = new URL(location.href);
      canonical.search = new URLSearchParams({ claim: String(number) });
      canonical.hash = '';
      history.replaceState(null, '', canonical);
    } catch (error) {
      if (current !== request) return;
      if (error instanceof MissingFile) {
        get('status').textContent = 'No stamp has been issued for claim #' + number + ' yet.';
      } else if (error instanceof InvalidStamp) {
        get('status').textContent = 'Stamp not verified. The public record or its artwork did not pass verification.';
      } else {
        get('status').textContent = 'Verification is unavailable right now. Try this lookup again.';
      }
    }
  }

  function snippet(card) {
    const { record, title, base, permalink } = card;
    return [
      '<a href="' + permalink + '"><img src="' + site + base + '.svg" width="220" alt="' + title + ', issued to ' + record.holder + '."></a>',
      '',
      'Issued to [' + record.holder + '](https://github.com/' + record.holder.slice(1) + ') · From [' + record.issuer +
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
  const query = new URLSearchParams(location.search).get('claim');
  if (query !== null) {
    get('claim').value = query;
    lookup(query);
  }
})();
