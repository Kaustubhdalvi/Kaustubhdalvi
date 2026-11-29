(() => {
  'use strict';

  const get = id => document.getElementById(id);
  const picker = get('stamp-picker');
  const flip = get('gallery-flip');
  const claimLink = get('payment-claim');
  const methods = ['paypal', 'upi'];
  const issueApi = 'https://api.github.com/repos/Kaustubhdalvi/Kaustubhdalvi';
  const consent = '- [x] Issue this stamp to my GitHub username and credit five points on the public leaderboard for this payment.';
  const paypal = get('paypal-pay');
  const upi = get('upi-pay');
  const retry = get('upi-retry');
  const biscuitClaim = claimLink.href;
  const biscuitInstructions = get('claim-instructions').innerHTML;
  const paypalUrl = paypal.href;
  const displayInr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
  const displayDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
  const hour = 60 * 60 * 1000;
  let chosenStamp = null;
  let claimNumber = '';
  let verifiedClaim = false;
  let alreadyIssued = false;
  let claimMessage = '';
  let claimRequest = null;
  let quote = null;
  let checking = false;
  let checkedAt = 0;
  let nextRefresh;

  function renderCheckout() {
    const dollars = chosenStamp ? 5 : 1;
    const number = claimNumber;
    const hasNumber = /^[1-9][0-9]{0,9}$/.test(number);
    const mayPay = chosenStamp ? verifiedClaim : (hasNumber || !number);
    const invalid = Boolean(number) && !hasNumber;
    const title = chosenStamp?.radio.value;
    const memo = mayPay && hasNumber ? (title ? 'Stamp #' + number + ' · ' + title : 'Biscuit #' + number) : '';
    for (const method of methods) {
      const field = get(method + '-claim');
      field.setAttribute('aria-invalid', String(invalid));
      const check = get(method + '-check-claim');
      check.hidden = !chosenStamp || verifiedClaim;
      check.disabled = !hasNumber || Boolean(claimRequest);
      get(method + '-claim-status').textContent = invalid ? 'Enter a positive GitHub issue number.' : claimMessage;
    }
    get('paypal-memo').hidden = !memo;
    get('paypal-memo-text').textContent = memo;
    get('issued-link-row').hidden = !(chosenStamp && (verifiedClaim || alreadyIssued));
    get('issued-link').href = hasNumber ? './bowl-stamp.html?claim=' + number : './bowl-stamp.html';
    get('paypal-amount').textContent = '$' + dollars + '.00 USD';
    if (mayPay) {
      paypal.href = paypalUrl;
      paypal.removeAttribute('aria-disabled');
    } else {
      paypal.removeAttribute('href');
      paypal.setAttribute('aria-disabled', 'true');
    }

    const amount = quote ? window.BiscuitRates.inrAmount(quote, dollars) : null;
    get('upi-amount').textContent = amount ? displayInr.format(Number(amount)) + ' INR' : '$' + dollars + '.00 in INR';
    upi.hidden = !amount;
    if (!amount || !mayPay) {
      upi.removeAttribute('href');
      upi.setAttribute('aria-disabled', 'true');
      return;
    }
    const params = new URLSearchParams({
      pa: get('upi-address').textContent, pn: 'Kaustubh Dalvi', am: amount, cu: 'INR'
    });
    if (memo) params.set('tn', chosenStamp ? memo + ' · ECB ' + quote.date : memo);
    upi.href = 'upi://pay?' + params.toString().replace(/\+/g, '%20');
    upi.removeAttribute('aria-disabled');
  }

  function clearClaim() {
    if (claimRequest) claimRequest.abort();
    claimRequest = null;
    verifiedClaim = false;
    alreadyIssued = false;
    claimMessage = '';
  }

  function fieldValue(body, heading) {
    const values = [];
    let current = null;
    for (const line of body.replaceAll('\r\n', '\n').split('\n')) {
      if (/^#{1,6}[ \t]/.test(line)) {
        current = line.trimEnd() === '### ' + heading ? [] : null;
        if (current) values.push(current);
      } else if (current) current.push(line);
    }
    return values.length === 1 ? values[0].join('\n').trim() : '';
  }

  async function checkClaim(method) {
    if (!chosenStamp || !/^[1-9][0-9]{0,9}$/.test(claimNumber) || claimRequest) return;
    const number = claimNumber;
    const title = chosenStamp.radio.value;
    const controller = new AbortController();
    const options = { signal: controller.signal, credentials: 'omit', cache: 'no-store', redirect: 'error' };
    const timeout = setTimeout(() => controller.abort(), 10000);
    claimRequest = controller;
    claimMessage = 'Checking claim #' + number + ' on GitHub…';
    methods.forEach(name => get(name + '-claim-status').setAttribute('aria-live', name === method ? 'polite' : 'off'));
    renderCheckout();
    try {
      const response = await fetch(issueApi + '/issues/' + number, options);
      if (response.status === 404) throw 'GitHub could not find that claim. Check the issue number.';
      if (!response.ok) throw Error();
      const issue = await response.json();
      if (claimRequest !== controller) return;
      if (issue.number !== Number(number) || issue.pull_request || issue.title !== 'Claim a yard stamp' ||
          issue.user?.type !== 'User' || typeof issue.user.login !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(issue.user.login) ||
          typeof issue.body !== 'string') {
        throw 'This issue is not a yard stamp claim. Use the issue you opened for this stamp.';
      }
      if (fieldValue(issue.body, 'Stamp design') !== title) {
        throw 'This claim does not select ' + title + '. Choose its matching stamp or open a new claim.';
      }
      if (fieldValue(issue.body, 'Stamp and leaderboard credit').replace('- [X] ', '- [x] ') !== consent) {
        throw 'This claim is missing the public stamp and leaderboard opt-in.';
      }
      const issued = await fetch(issueApi + '/contents/docs/stamps/issued/' + number + '.json?ref=main', options);
      if (claimRequest !== controller) return;
      if (issued.ok) {
        alreadyIssued = true;
        throw 'This claim already has an issued stamp. Open a new claim for another purchase.';
      }
      if (issued.status !== 404) throw Error();
      verifiedClaim = true;
      claimMessage = 'Claim #' + number + ' matches ' + title + ' for @' + issue.user.login + '.';
    } catch (error) {
      if (claimRequest !== controller) return;
      claimMessage = typeof error === 'string' ? error : 'GitHub could not check this claim. Try “Check claim” again.';
    } finally {
      clearTimeout(timeout);
      if (claimRequest === controller) {
        claimRequest = null;
        renderCheckout();
      }
    }
  }

  function checkoutUrl(edition) {
    const url = new URL(location.href);
    if (edition) url.searchParams.set('stamp', edition.radio.dataset.stamp);
    else url.searchParams.delete('stamp');
    url.hash = 'checkout';
    return url;
  }

  function stampClaimUrl(edition) {
    const url = new URL(picker.getAttribute('action'));
    url.searchParams.set('template', picker.querySelector('input[name="template"]').value);
    url.searchParams.set('stamp', edition.radio.value);
    return url.href;
  }

  function choose(edition, moveFocus = true) {
    if (chosenStamp !== edition) {
      clearClaim();
      claimNumber = '';
      methods.forEach(method => { get(method + '-claim').value = ''; });
    }
    chosenStamp = edition;
    get('payment-heading').textContent = edition ? 'Collect ' + edition.radio.value : 'Send a biscuit';
    claimLink.href = edition ? stampClaimUrl(edition) : biscuitClaim;
    claimLink.textContent = edition ? 'Open a stamp claim ↗' : 'Open a biscuit claim ↗';
    get('choose-biscuit').hidden = !edition;
    document.querySelectorAll('.claim-label').forEach(label => {
      label.textContent = edition ? 'GitHub claim # (required)' : 'GitHub claim # (optional)';
    });
    methods.forEach(method => { get(method + '-claim').required = Boolean(edition); });
    if (edition) {
      get('claim-instructions').textContent = 'Open a GitHub claim for this design. Check its issue number below, then send US$5 with the payment note shown.';
    } else {
      get('claim-instructions').innerHTML = biscuitInstructions;
    }
    renderCheckout();
    if (moveFocus) {
      history.replaceState(null, '', checkoutUrl(edition));
      get('payment-heading').focus({ preventScroll: true });
      get('checkout').scrollIntoView({ block: 'start' });
    }
  }

  function prepareGallery() {
    const cards = Array.from(get('stamp-previews').querySelectorAll('.stamp-item'));
    const editions = Array.from(picker.querySelectorAll('input[name="stamp"]'), radio => {
      const card = cards.find(article => article.dataset.stamp === radio.dataset.stamp);
      const front = card.querySelector('.stamp-front');
      const back = get('stamp-back-template').content.firstElementChild.cloneNode(true);
      front.after(back);
      return { radio, card, front, back };
    });
    let preview;

    function showSide(reversed) {
      preview.card.classList.toggle('is-flipped', reversed);
      flip.setAttribute('aria-pressed', String(reversed));
      preview.front.inert = reversed;
      preview.front.setAttribute('aria-hidden', String(reversed));
      preview.back.inert = !reversed;
      preview.back.setAttribute('aria-hidden', String(!reversed));
    }

    function showPreview(edition) {
      preview = edition;
      for (const entry of editions) {
        const selected = entry === edition;
        entry.radio.checked = selected;
        entry.card.hidden = !selected;
        entry.card.inert = !selected;
      }
      flip.setAttribute('aria-controls', edition.card.querySelector('.stamp-stage').id);
      showSide(false);
    }

    for (const edition of editions) {
      edition.radio.addEventListener('change', () => {
        if (edition.radio.checked) showPreview(edition);
      });
    }
    flip.hidden = false;
    flip.addEventListener('click', () => showSide(flip.getAttribute('aria-pressed') === 'false'));
    picker.addEventListener('submit', event => {
      event.preventDefault();
      const selected = editions.find(edition => edition.radio.checked);
      if (!selected) return;
      if (selected !== preview) showPreview(selected);
      choose(selected);
    });
    const requested = new URLSearchParams(location.search).get('stamp');
    const initial = editions.find(edition => edition.radio.dataset.stamp === requested);
    showPreview(initial || editions.find(edition => edition.radio.checked) || editions[0]);
    if (initial) choose(initial, false);
  }

  async function refreshRate(force = false) {
    if (checking || (!force && quote && Date.now() - checkedAt < hour && Date.now() < quote.expiresAt)) return;
    checking = true;
    clearTimeout(nextRefresh);
    quote = null;
    retry.hidden = true;
    renderCheckout();
    const note = get('upi-rate-note');
    note.textContent = 'Checking the latest USD to INR rate…';
    try {
      quote = await window.BiscuitRates.getInrQuote();
      checkedAt = Date.now();
      note.textContent = quote.source + ' · ' + displayDate.format(new Date(quote.date + 'T00:00:00Z'));
    } catch {
      note.textContent = 'The current rate is unavailable. Retry to get the INR amount.';
      retry.hidden = false;
    } finally {
      checking = false;
      renderCheckout();
      const delay = quote ? Math.min(hour, Math.max(0, quote.expiresAt - Date.now())) : hour;
      nextRefresh = setTimeout(() => refreshRate(true), delay);
    }
  }

  prepareGallery();
  document.querySelectorAll('.method-claim').forEach(row => { row.hidden = false; });
  get('choose-biscuit').addEventListener('click', () => choose(null));
  document.querySelectorAll('[data-biscuit]').forEach(link => {
    link.href = checkoutUrl(null).href;
    link.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      choose(null);
    });
  });
  for (const method of methods) {
    const field = get(method + '-claim');
    field.addEventListener('input', () => {
      clearClaim();
      claimNumber = field.value;
      methods.forEach(name => { get(name + '-claim').value = claimNumber; });
      renderCheckout();
    });
    get(method + '-check-claim').addEventListener('click', () => checkClaim(method));
  }
  upi.addEventListener('click', event => {
    if (!quote || Date.now() >= quote.expiresAt) {
      event.preventDefault();
      refreshRate(true);
    }
  });
  retry.addEventListener('click', () => refreshRate(true));
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refreshRate();
  });
  refreshRate();
})();
