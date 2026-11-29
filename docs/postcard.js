(() => {
  'use strict';

  const project = 'Kaustubhdalvi/Kaustubhdalvi';
  const site = 'https://kaustubhdalvi.github.io/Kaustubhdalvi/';
  const codeFormat = /^YARD-SEND-([1-9]\d{0,15})-[0-9A-F]{12}$/;
  const loginFormat = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
  const assetPaths = ['postcards/send-off-front.jpg', 'postcards/send-off-back.jpg'];
  const get = id => document.getElementById(id);
  const context = get('context');
  let readme = '';

  class CardError extends Error {}

  function flip(showBack) {
    get('scene').classList.toggle('on-back', showBack);
    get('front').inert = showBack;
    get('back').inert = !showBack;
    get('front').setAttribute('aria-hidden', String(showBack));
    get('back').setAttribute('aria-hidden', String(!showBack));
    get('flip').textContent = showBack ? 'See front' : 'Turn postcard over';
    get('side').textContent = showBack ? 'Back' : 'Front';
  }

  function toggleFace() {
    flip(!get('scene').classList.contains('on-back'));
  }

  function decode64(value) {
    return Uint8Array.from(atob(value), character => character.charCodeAt(0));
  }

  async function publicFile(url) {
    const response = await fetch(url, { cache: 'no-cache' });
    if (!response.ok) throw new Error('Request failed');
    return response;
  }

  async function accountId(login) {
    const reply = await fetch('https://api.github.com/users/' + encodeURIComponent(login));
    if (reply.status === 404) throw new CardError('That GitHub username could not be found.');
    if (!reply.ok) throw new CardError('GitHub account lookup is unavailable. You can also search with your postcard serial.');
    const account = await reply.json();
    if (!Number.isSafeInteger(account.id) || account.id < 1) throw new Error('Invalid account response');
    return account.id;
  }

  async function fetchRecord(id) {
    const path = 'postcards/records/' + id + '.json';
    try {
      const raw = await publicFile('https://raw.githubusercontent.com/' + project + '/main/' + path);
      return await raw.json();
    } catch {
      // The contents endpoint can see a freshly committed record before the raw file cache.
      const reply = await fetch('https://api.github.com/repos/' + project + '/contents/' + path + '?ref=main',
        { cache: 'no-cache', headers: { Accept: 'application/vnd.github.raw+json' } });
      if (reply.status === 404) throw new CardError('No issued postcard was found for this account. If you just claimed it, open the link in your claim once it is ready.');
      if (!reply.ok) throw new Error('Registry unavailable');
      return await reply.json();
    }
  }

  async function signedClaim(envelope) {
    const keyText = await (await publicFile('postcards/issuer-public.pem')).text();
    const der = decode64(keyText.replace('-----BEGIN PUBLIC KEY-----', '').replace('-----END PUBLIC KEY-----', '').trim());
    const key = await crypto.subtle.importKey('spki', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const payload = decode64(envelope.payload);
    const signature = decode64(envelope.signature);
    const valid = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, signature, payload);
    if (!valid) throw new CardError('The signature could not be verified for this record.');
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload));
  }

  function checkFields(claim, expectedId, expectedCode) {
    const parts = codeFormat.exec(claim.code);
    if (!parts || parts[1] !== String(expectedId) || claim.holderId !== expectedId ||
        claim.format !== 'yard.postcard.v1' || claim.purpose !== 'trail-completion' ||
        claim.trail !== 'the-welcoming-committee/puzzle-trail-v1' || claim.design !== 'The Little Send-Off' ||
        claim.issuer !== '@Kaustubhdalvi' || typeof claim.holder !== 'string' || !claim.holder.startsWith('@') ||
        !loginFormat.test(claim.holder.slice(1)) || !Number.isSafeInteger(claim.issue) || claim.issue < 1 ||
        typeof claim.earnedAt !== 'string' || !Number.isFinite(Date.parse(claim.earnedAt))) {
      throw new CardError('This record could not be verified for this postcard.');
    }
    if (expectedCode && claim.code !== expectedCode) throw new CardError('This serial does not match the issued postcard.');
  }

  async function checkArtwork(path, expectedDigest) {
    const blob = await (await publicFile(path)).blob();
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
    const digest = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
    if (digest !== expectedDigest) throw new CardError('The artwork does not match the signed postcard.');
    return blob;
  }

  function snippetFor(claim) {
    const permalink = site + 'postcard.html?code=' + claim.code;
    return [
      '<a href="' + permalink + '"><img src="' + site + assetPaths[0] + '" width="520" alt="The Little Send-Off. Six puzzles solved by ' + claim.holder + '. Verify this postcard."></a>',
      '',
      '<details>',
      '<summary>Turn the postcard over</summary>',
      '',
      '<a href="' + permalink + '#back"><img src="' + site + assetPaths[1] + '" width="520" alt="A note from Cocoa’s yard. View the signed reverse."></a>',
      '',
      '</details>',
      '',
      'Earned by [' + claim.holder + '](https://github.com/' + claim.holder.slice(1) + ') · [Verify ' + claim.code + '](' + permalink + '#verify) · From [@Kaustubhdalvi](https://github.com/Kaustubhdalvi)'
    ].join('\n');
  }

  function showIssued(claim, artwork) {
    // Display the bytes that passed the hash check, including with a cold or changing HTTP cache.
    get('front').querySelector('img').src = URL.createObjectURL(artwork[0]);
    get('back').querySelector('img').src = URL.createObjectURL(artwork[1]);
    const login = claim.holder.slice(1);
    get('recipient').href = 'https://github.com/' + login;
    get('recipient').textContent = claim.holder;
    get('recipient').hidden = false;
    get('imprint-label').textContent = 'Issued to';
    get('serial').textContent = claim.code;
    get('serial').hidden = false;
    get('signed-solver').textContent = claim.holder;
    get('account-id').textContent = '#' + claim.holderId;
    get('account-id').href = 'https://api.github.com/user/' + claim.holderId;
    get('issued').textContent = new Intl.DateTimeFormat(undefined, {
      dateStyle: 'long', timeZone: 'UTC'
    }).format(new Date(claim.earnedAt));
    get('signed-code').textContent = claim.code;
    get('claim-issue').href = 'https://github.com/' + project + '/issues/' + claim.issue;
    get('claim-issue').textContent = 'GitHub claim #' + claim.issue;
    readme = snippetFor(claim);
    get('certificate').hidden = false;
    get('copy').hidden = false;
    context.textContent = 'Verified postcard · Earned by ' + claim.holder;
    const permalink = new URL(location.href);
    permalink.search = new URLSearchParams({ code: claim.code });
    history.replaceState(null, '', permalink);
    if (location.hash === '#verify') {
      get('certificate').open = true;
      get('certificate').scrollIntoView({ block: 'nearest' });
    }
  }

  async function find(query, serialOnly) {
    context.textContent = 'Checking the issuer’s signature and postcard artwork…';
    get('imprint-label').textContent = 'Awaiting verification';
    try {
      if (!window.crypto?.subtle) throw new CardError('Open this page over HTTPS in a browser with signature verification support.');
      const code = query.trim().toUpperCase();
      const parts = codeFormat.exec(code);
      const login = query.trim().replace(/^@/, '');
      if ((!parts && (serialOnly || !loginFormat.test(login))) || (parts && !Number.isSafeInteger(Number(parts[1])))) {
        throw new CardError('Enter a complete postcard serial or GitHub username.');
      }
      const id = parts ? Number(parts[1]) : await accountId(login);
      const claim = await signedClaim(await fetchRecord(id));
      checkFields(claim, id, parts ? code : null);
      const artwork = await Promise.all([checkArtwork(assetPaths[0], claim.frontSHA256), checkArtwork(assetPaths[1], claim.backSHA256)]);
      showIssued(claim, artwork);
    } catch (error) {
      get('imprint-label').textContent = 'Postcard preview';
      context.textContent = error instanceof CardError ? error.message : 'The postcard could not be verified right now. Try the lookup again.';
      get('lookup').open = true;
    }
  }

  get('flip').hidden = false;
  flip(location.hash === '#back' || location.hash === '#verify');
  get('flip').addEventListener('click', toggleFace);
  get('scene').addEventListener('click', event => {
    if (!event.target.closest('a,button')) toggleFace();
  });
  get('serial').addEventListener('click', () => {
    get('certificate').open = true;
    get('certificate').querySelector('summary').focus();
  });
  get('copy').addEventListener('click', async () => {
    if (!readme) return;
    try {
      await navigator.clipboard.writeText(readme);
      get('copy-status').textContent = 'Copied. Paste the postcard into your GitHub profile README.';
    } catch {
      get('manual-copy').hidden = false;
      get('snippet').value = readme;
      get('snippet').focus();
      get('snippet').select();
      get('copy-status').textContent = 'Your README snippet is selected for copying.';
    }
  });
  if (location.hash === '#lookup') get('lookup').open = true;
  const params = new URLSearchParams(location.search);
  if (params.has('code') || params.has('lookup')) {
    const hasCode = params.has('code');
    const query = params.get(hasCode ? 'code' : 'lookup');
    get('lookup-input').value = query;
    find(query, hasCode);
  }
})();
