(() => {
  'use strict';

  const project = 'Kaustubhdalvi/Kaustubhdalvi';
  const site = 'https://kaustubhdalvi.github.io/Kaustubhdalvi/';
  const codeFormat = /^YARD-SEND-([1-9]\d{0,15})-[0-9A-F]{12}$/;
  const loginFormat = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;
  const digestFormat = /^[a-f0-9]{64}$/;
  const frontPath = 'postcards/send-off-front.jpg';
  const get = id => document.getElementById(id);
  const context = get('context');
  let verified;
  let attempt = 0;
  let readme = '';
  let imageUrls = [];

  class InvalidRecord extends Error {}
  class MissingRecord extends InvalidRecord {}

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

  function clearResult() {
    attempt++;
    verified = null;
    readme = '';
    get('viewer').hidden = true;
    get('verified-actions').hidden = true;
    get('view').hidden = false;
    get('view').disabled = false;
    get('download').disabled = false;
    get('certificate').open = false;
    get('manual-copy').hidden = true;
    get('action-status').textContent = '';
    get('copy-status').textContent = '';
    get('snippet').value = '';
    context.textContent = '';
    for (const id of ['front-art', 'back-art']) get(id).removeAttribute('src');
    imageUrls.forEach(url => URL.revokeObjectURL(url));
    imageUrls = [];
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
    if (reply.status === 404) throw new InvalidRecord('No issued postcard was found for this username.');
    if (!reply.ok) throw new Error('GitHub account lookup unavailable');
    const account = await reply.json();
    if (!Number.isSafeInteger(account.id) || account.id < 1) throw new Error('Invalid account response');
    return account.id;
  }

  async function parseRecord(response) {
    try {
      return await response.json();
    } catch {
      throw new InvalidRecord('The published record could not be read.');
    }
  }

  async function fetchRecord(path) {
    // A cached raw file can still contain the signature of a retired or superseded award.
    const url = 'https://api.github.com/repos/' + project + '/contents/' + path + '?ref=main&check=' + Date.now();
    const reply = await fetch(url, { cache: 'no-store', headers: { Accept: 'application/vnd.github.raw+json' } });
    if (reply.status === 404) throw new MissingRecord('No issued postcard was found. If you just claimed one, wait for the link in your claim.');
    if (!reply.ok) throw new Error('Registry unavailable');
    return await parseRecord(reply);
  }

  async function issuerKey(keyText) {
    const der = decode64(keyText.replace('-----BEGIN PUBLIC KEY-----', '').replace('-----END PUBLIC KEY-----', '').trim());
    return crypto.subtle.importKey('spki', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  }

  async function signedClaim(envelope, key) {
    try {
      if (typeof envelope?.payload !== 'string' || typeof envelope.signature !== 'string') throw new Error();
      const payload = decode64(envelope.payload);
      const signature = decode64(envelope.signature);
      if (!await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, signature, payload)) throw new Error();
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload));
    } catch {
      throw new InvalidRecord('The issuer’s signature could not be verified for this record.');
    }
  }

  function checkFields(claim, expectedId, expectedCode) {
    const parts = typeof claim?.code === 'string' && codeFormat.exec(claim.code);
    if (!parts || parts[1] !== String(expectedId) || claim.holderId !== expectedId ||
        claim.format !== 'yard.postcard.v1' || claim.purpose !== 'trail-completion' ||
        claim.trail !== 'the-welcoming-committee/puzzle-trail-v1' || claim.design !== 'The Little Send-Off' ||
        (claim.artVersion !== undefined && claim.artVersion !== 2) ||
        typeof claim.frontSHA256 !== 'string' || !digestFormat.test(claim.frontSHA256) ||
        typeof claim.backSHA256 !== 'string' || !digestFormat.test(claim.backSHA256) ||
        claim.issuer !== '@Kaustubhdalvi' || typeof claim.holder !== 'string' || !claim.holder.startsWith('@') ||
        !loginFormat.test(claim.holder.slice(1)) || !Number.isSafeInteger(claim.issue) || claim.issue < 1 ||
        typeof claim.earnedAt !== 'string' || !Number.isFinite(Date.parse(claim.earnedAt))) {
      throw new InvalidRecord('The record does not match this postcard.');
    }
    if (expectedCode && claim.code !== expectedCode) throw new InvalidRecord('This serial does not match the issued postcard.');
  }

  async function currentEdition(id, expectedCode) {
    const original = await fetchRecord('postcards/records/' + id + '.json');
    if (Number.isSafeInteger(original?.retiredThroughIssue) && original.retiredThroughIssue > 0) {
      throw new MissingRecord('This account has no current puzzle postcard.');
    }
    const keyText = await (await publicFile('postcards/issuer-public.pem')).text();
    const key = await issuerKey(keyText);
    const claim = await signedClaim(original, key);
    checkFields(claim, id, expectedCode);
    const issued = { claim, envelope: original, keyText };
    if (claim.artVersion === 2) return issued;

    // A separate signed edition can personalize a keepsake while preserving its original award.
    let revision;
    try {
      revision = await fetchRecord('postcards/revisions/2/' + id + '.json');
    } catch (error) {
      if (error instanceof MissingRecord) return issued;
      throw error;
    }
    const updated = await signedClaim(revision, key);
    checkFields(updated, id, claim.code);
    const fields = new Set([...Object.keys(claim), ...Object.keys(updated)]);
    fields.delete('artVersion');
    fields.delete('backSHA256');
    if (updated.artVersion !== 2 || [...fields].some(field => JSON.stringify(updated[field]) !== JSON.stringify(claim[field]))) {
      throw new InvalidRecord('The revised edition does not match the original award.');
    }
    return { claim: updated, envelope: revision, keyText };
  }

  async function checkArtwork(path, expectedDigest) {
    const blob = await (await publicFile(path)).blob();
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
    const digest = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
    if (digest !== expectedDigest) throw new InvalidRecord('The artwork does not match the signed record.');
    return blob;
  }

  function snippetFor(card) {
    const { claim, permalink, backPath } = card;
    const owner = '[' + claim.holder + '](https://github.com/' + claim.holder.slice(1) + ')';
    const serial = '[' + claim.code + '](' + permalink + ')';
    return [
      '<a href="' + permalink + '"><img src="' + site + frontPath + '" width="520" alt="The Little Send-Off, earned by ' + claim.holder + '."></a>',
      '', 'Earned by ' + owner + ' · ' + serial + ' · From [@Kaustubhdalvi](https://github.com/Kaustubhdalvi)', '',
      '<details>', '<summary>Turn the postcard over</summary>', '',
      'Dear ' + claim.holder + ',', '',
      '<a href="' + permalink + '#back"><img src="' + site + backPath + '" width="520" alt="A note from Cocoa’s yard."></a>',
      '', 'Issued to ' + owner + ' · ' + serial, '', '</details>'
    ].join('\n');
  }

  function showIssued(card, artwork) {
    const { claim } = card;
    imageUrls = artwork.map(blob => URL.createObjectURL(blob));
    get('front-art').src = imageUrls[0];
    get('back-art').src = imageUrls[1];
    get('front-holder').href = 'https://github.com/' + claim.holder.slice(1);
    get('front-holder').textContent = claim.holder;
    get('front').setAttribute('data-long-holder', String(claim.holder.slice(1).length > 32));
    get('front-serial').textContent = claim.code;
    get('serial').textContent = claim.code;
    const personal = card.layout === 'personalized';
    const greeting = 'Dear ' + claim.holder + ',';
    get('greeting').textContent = greeting;
    get('greeting').hidden = !personal;
    // Longer enterprise handles can wrap within the reserved two-line salutation.
    get('greeting').style.setProperty('--greeting-size', Math.min(3.5, 148 / greeting.length) + 'cqw');
    get('back-art').alt = 'From the first star to the final checkmate, you made it. Cocoa saved this little boat for you. From the yard, ' +
      (personal ? 'Kaustubh Dalvi.' : '@Kaustubhdalvi.');
    get('back-holder-label').textContent = personal ? 'Issued to' : 'Dear';
    get('back-holder').textContent = personal ? claim.holder : claim.holder + ',';
    get('signed-solver').textContent = claim.holder;
    get('account-id').textContent = '#' + claim.holderId;
    get('account-id').href = 'https://api.github.com/user/' + claim.holderId;
    get('issued').textContent = new Intl.DateTimeFormat(undefined, {
      dateStyle: 'long', timeZone: 'UTC'
    }).format(new Date(claim.earnedAt));
    get('signed-code').textContent = claim.code;
    get('claim-issue').href = 'https://github.com/' + project + '/issues/' + claim.issue;
    get('claim-issue').textContent = 'GitHub claim #' + claim.issue;
    readme = snippetFor(card);
    flip(location.hash === '#back');
    get('viewer').hidden = false;
    get('view').hidden = true;
    get('certificate').open = location.hash === '#verify';
    get('card-title').focus();
  }

  async function useCard(action) {
    const card = verified;
    if (!card || get('download').disabled) return;
    const status = get('action-status');
    get('view').disabled = get('download').disabled = true;
    status.textContent = 'Checking both postcard images…';
    try {
      card.artwork ??= await Promise.all([
        checkArtwork(frontPath, card.claim.frontSHA256),
        checkArtwork(card.backPath, card.claim.backSHA256)
      ]);
      if (verified !== card) return;
      if (action === 'view') {
        showIssued(card, card.artwork);
        status.textContent = '';
      } else {
        await window.downloadPostcard(card);
        if (verified === card) status.textContent = 'Your signed postcard is ready. Open the downloaded HTML file to flip or print it.';
      }
    } catch (error) {
      if (verified !== card) return;
      if (error instanceof InvalidRecord) {
        clearResult();
        context.textContent = 'Not verified. ' + error.message;
      } else {
        status.textContent = 'Your postcard could not be opened right now. Try again.';
      }
    } finally {
      if (verified === card) get('view').disabled = get('download').disabled = false;
    }
  }

  async function find(query, serialOnly) {
    clearResult();
    const current = attempt;
    context.textContent = 'Checking the issuer’s signature…';
    try {
      if (!window.crypto?.subtle) throw new Error('Signature verification unavailable');
      const code = query.trim().toUpperCase();
      const parts = codeFormat.exec(code);
      const login = query.trim().replace(/^@/, '');
      if ((!parts && (serialOnly || !loginFormat.test(login))) || (parts && !Number.isSafeInteger(Number(parts[1])))) {
        throw new InvalidRecord('Enter a complete postcard serial or GitHub username.');
      }
      const id = parts ? Number(parts[1]) : await accountId(login);
      const { claim, envelope, keyText } = await currentEdition(id, parts ? code : null);
      if (current !== attempt) return;
      const personalized = claim.artVersion === 2;
      verified = {
        claim, envelope, keyText, permalink: site + 'postcard.html?code=' + claim.code,
        layout: personalized ? 'personalized' : 'legacy',
        backPath: personalized ? 'postcards/send-off-back-signed.jpg' : 'postcards/send-off-back.jpg'
      };
      context.textContent = 'Verified. This postcard was issued to ' + claim.holder + '.';
      get('verified-actions').hidden = false;
      const permalink = new URL(location.href);
      permalink.search = new URLSearchParams({ code: claim.code });
      history.replaceState(null, '', permalink);
    } catch (error) {
      if (current !== attempt) return;
      context.textContent = error instanceof InvalidRecord ? 'Not verified. ' + error.message :
        'Verification unavailable. Try again over HTTPS when the registry is reachable.';
    }
  }

  get('lookup-input').addEventListener('input', clearResult);
  get('view').addEventListener('click', () => useCard('view'));
  get('download').addEventListener('click', () => useCard('download'));
  get('flip').addEventListener('click', toggleFace);
  get('scene').addEventListener('click', event => {
    if (!event.target.closest('a,button')) toggleFace();
  });
  get('serial').addEventListener('click', event => {
    event.preventDefault();
    get('certificate').open = true;
    get('certificate').querySelector('summary').focus();
  });
  get('copy').addEventListener('click', async () => {
    const snippet = readme;
    if (!snippet) return;
    try {
      await navigator.clipboard.writeText(snippet);
      if (readme === snippet) get('copy-status').textContent = 'Copied. Paste the postcard into your GitHub profile README.';
    } catch {
      if (readme !== snippet) return;
      get('manual-copy').hidden = false;
      get('snippet').value = snippet;
      get('snippet').focus();
      get('snippet').select();
      get('copy-status').textContent = 'Your README snippet is selected for copying.';
    }
  });
  const params = new URLSearchParams(location.search);
  if (params.has('code') || params.has('lookup')) {
    const hasCode = params.has('code');
    const query = params.get(hasCode ? 'code' : 'lookup');
    get('lookup-input').value = query;
    find(query, hasCode);
  }
})();
