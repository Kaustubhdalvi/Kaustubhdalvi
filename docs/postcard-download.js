(() => {
  'use strict';

  // This function travels with the exported file. It must work without a server or dependencies.
  async function openSavedPostcard() {
    const get = id => document.getElementById(id);
    const registry = 'https://kaustubhdalvi.github.io/Kaustubhdalvi/postcard.html';
    const codeFormat = /^YARD-SEND-([1-9]\d{0,15})-[0-9A-F]{12}$/;
    const decode = value => Uint8Array.from(atob(value), character => character.charCodeAt(0));

    if (!window.crypto?.subtle) {
      get('status').textContent = 'This browser cannot check the saved signature. Open the official record to verify it.';
      return;
    }
    try {
      const saved = JSON.parse(get('package').textContent);
      const key = await crypto.subtle.importKey('spki', decode(saved.key.replace(
        /-----BEGIN PUBLIC KEY-----|-----END PUBLIC KEY-----|\s/g, ''
      )), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
      const bytes = decode(saved.envelope.payload);
      const valid = await crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' }, key, decode(saved.envelope.signature), bytes
      );
      if (!valid) throw new Error('Invalid signature');
      const claim = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      const parts = codeFormat.exec(claim.code);
      if (!parts || parts[1] !== String(claim.holderId) || !Number.isSafeInteger(claim.holderId) ||
          claim.code !== saved.code || claim.format !== 'yard.postcard.v1' || claim.purpose !== 'trail-completion' ||
          claim.trail !== 'the-welcoming-committee/puzzle-trail-v1' || claim.design !== 'The Little Send-Off' ||
          claim.issuer !== '@Kaustubhdalvi' || typeof claim.holder !== 'string' || !/^@[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(claim.holder) ||
          !Number.isSafeInteger(claim.issue) || claim.issue < 1 || typeof claim.earnedAt !== 'string' ||
          !Number.isFinite(Date.parse(claim.earnedAt)) || (claim.artVersion !== undefined && claim.artVersion !== 2)) {
        throw new Error('Invalid record');
      }
      await Promise.all([claim.frontSHA256, claim.backSHA256].map(async (expected, index) => {
        const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', decode(saved.artwork[index])));
        const actual = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
        if (actual !== expected) throw new Error('Artwork mismatch');
      }));

      const permalink = registry + '?code=' + claim.code;
      get('official').href = permalink;
      get('front-serial').textContent = claim.code;
      get('back-serial').textContent = claim.code;
      get('back-serial').href = permalink;
      get('holder').textContent = claim.holder;
      get('holder').href = 'https://github.com/' + claim.holder.slice(1);
      const greeting = 'Dear ' + claim.holder + ',';
      get('back-holder').textContent = claim.artVersion === 2 ? 'Issued to ' + claim.holder : greeting;
      if (claim.artVersion === 2) {
        get('greeting').textContent = greeting;
        get('back-image').alt = greeting + ' From the first star to the final checkmate, you made it. Cocoa saved this little boat for you. From the yard, Kaustubh Dalvi.';
        // The greeting occupies 51% of a 1600-unit reverse. Scale long names into the allotted line.
        const pen = document.createElement('canvas').getContext('2d');
        if (pen) pen.font = 'italic 46px Georgia, serif';
        const width = pen ? pen.measureText(greeting).width : greeting.length * 26;
        if (width > 810) {
          get('greeting').setAttribute('textLength', '810');
          get('greeting').setAttribute('lengthAdjust', 'spacingAndGlyphs');
        }
      }
      get('front-image').src = 'data:image/jpeg;base64,' + saved.artwork[0];
      get('back-image').src = 'data:image/jpeg;base64,' + saved.artwork[1];
      get('status').textContent = 'Signature and both sides verified with the key in this file.';
      get('status').setAttribute('aria-live', 'polite');
      get('card').hidden = false;
      get('flip').addEventListener('click', () => {
        const wasBack = get('back').hidden === false;
        get('front').hidden = !wasBack;
        get('back').hidden = wasBack;
        get('flip').textContent = wasBack ? 'Turn postcard over' : 'See front';
      });
      get('print').addEventListener('click', () => window.print());
    } catch {
      get('status').textContent = 'Postcard not verified. The saved record, signature or artwork did not pass verification.';
    }
  }

  async function encodeArtwork(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const chunks = [];
    for (let start = 0; start < bytes.length; start += 32768) {
      chunks.push(String.fromCharCode(...bytes.subarray(start, start + 32768)));
    }
    return btoa(chunks.join(''));
  }

  window.downloadPostcard = async function downloadPostcard({ claim, envelope, keyText, artwork }) {
    if (!/^YARD-SEND-[1-9]\d{0,15}-[0-9A-F]{12}$/.test(claim.code)) throw new Error('Invalid postcard serial');
    const permalink = 'https://kaustubhdalvi.github.io/Kaustubhdalvi/postcard.html?code=' + claim.code;
    const data = JSON.stringify({
      code: claim.code, envelope: { payload: envelope.payload, signature: envelope.signature }, key: keyText,
      artwork: await Promise.all(artwork.map(encodeArtwork))
    }).replace(/</g, '\\u003c');
    const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>The Little Send-Off · Signed postcard</title>
<style>
:root{font:100%/1.5 system-ui,sans-serif;color:#142c3c;background:#eff5f8}
*{box-sizing:border-box}body{margin:0}main{width:min(94%,54rem);margin:clamp(1rem,5vh,3rem) auto}
h1{font:500 clamp(2.2rem,6vw,3.6rem)/1.05 Georgia,serif;margin:0}
p{margin:.8rem 0;color:#435f71}a{color:#215b75;text-underline-offset:.2em}
figure{margin:.8rem 0;overflow:hidden;background:#eef0e7;border:1px solid #9cadb3;border-radius:3px}
.art{position:relative}.issuer{position:absolute;right:2.9%;bottom:4.1%;width:16%;height:7.5%}img{width:100%;display:block;height:auto;aspect-ratio:2/1}
svg{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
#greeting{fill:#173749;font:italic 46px Georgia,serif}
figcaption{background:#edeee4;color:#163247;display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:.25rem 1rem;padding:.55rem 3.8%;border-top:1px solid #9aa8a5;font:italic 500 .94rem/1.25 Georgia,serif}
figcaption>*{min-width:0;max-width:100%;overflow-wrap:anywhere}figcaption a{color:inherit}.serial{font:600 .76rem/1.45 ui-monospace,monospace;overflow-wrap:anywhere}
.actions{display:flex;flex-wrap:wrap;gap:.5rem}
button{background:#193b50;color:#f3f7f8;font:600 .9rem/1.2 system-ui,sans-serif;border:1px solid #193b50;border-radius:5px;min-height:42px;padding:.5rem 1rem;cursor:pointer}
button:focus-visible,a:focus-visible{outline:3px solid #bf812e;outline-offset:3px}
footer{margin:1.3rem 0;font-size:.9rem} [hidden]{display:none!important}
@media (prefers-color-scheme:dark){:root{background:#101f2c;color:#f4f1df}p{color:#b5ccd8}a{color:#abe0f0}figcaption a{color:#183346}}
@media print{
  @page{margin:12mm}main{width:min(100%,155mm);margin:0 auto}
  :root,p,footer a{background:white;color:#152d3d}h1{font-size:18pt}p,footer{font-size:9pt}
  #card:not([hidden]) figure[hidden]{display:block!important}figure{break-inside:avoid}
  .actions{display:none}.serial{font-size:7pt}footer{margin:.5rem 0}
}
</style></head><body><main><h1>The Little Send-Off</h1>
<p id="status" role="status">Checking the saved signature and artwork…</p>
<noscript><p>Enable JavaScript to verify this file, or open the official record.</p></noscript>
<div id="card" hidden>
  <figure id="front"><div class="art"><img id="front-image" alt="Cocoa watches a paper boat sail past the cottage. Six of six puzzles solved."><a class="issuer" href="https://github.com/Kaustubhdalvi" aria-label="Visit the issuer @Kaustubhdalvi on GitHub"></a></div>
    <figcaption><span>Earned by <a id="holder"></a></span><span class="serial">No. <span id="front-serial"></span></span></figcaption></figure>
  <figure id="back" hidden><div class="art"><img id="back-image" alt="A handwritten note from Cocoa’s yard, beside a paper boat stamp.">
    <svg viewBox="0 0 1600 800" aria-hidden="true"><text id="greeting" x="67" y="320"></text></svg></div>
    <figcaption><span id="back-holder"></span><a id="back-serial" class="serial" aria-label="Verify this postcard by its serial"></a></figcaption></figure>
  <div class="actions"><button type="button" id="flip">Turn postcard over</button><button type="button" id="print">Print both sides</button></div>
</div>
<footer><a id="official" href="${permalink}">Check the official issuer’s record ↗</a></footer></main>
<script id="package" type="application/json">${data}</script>
<script>(${openSavedPostcard.toString()})();</script></body></html>`;
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = claim.code + '.html';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };
})();
