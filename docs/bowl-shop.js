(() => {
  'use strict';

  if (new URLSearchParams(location.search).has('free_at')) return;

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
  const bowlForm = get('custom-bowl-form');
  const bowlInput = get('custom-bowl-amount');
  const bowlClaim = claimLink.href;
  const bowlInstructions = get('claim-instructions').innerHTML;
  const paypalUrl = paypal.href;
  const displayInr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
  const displayDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
  const hour = 60 * 60 * 1000;
  let chosenStamp = null;
  let customAmount = '1.00';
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
    const dollars = chosenStamp ? '5.00' : customAmount;
    get('member-eligibility').hidden = Boolean(chosenStamp) || !customAmount || Number(customAmount) <= 20;
    const number = claimNumber;
    const hasNumber = /^[1-9][0-9]{0,9}$/.test(number);
    const mayPay = chosenStamp ? verifiedClaim : Boolean(customAmount) && (hasNumber || !number);
    const invalid = Boolean(number) && !hasNumber;
    const title = chosenStamp?.radio.value;
    const memo = mayPay && hasNumber ? (title ? 'Stamp #' + number + ' · ' + title : 'Bowl #' + number) : '';
    for (const method of methods) {
      const field = get(method + '-claim');
      field.disabled = !dollars;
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
    const usd = dollars ? '$' + dollars : '';
    get('paypal-amount').textContent = usd ? usd + ' USD' : 'Enter a USD amount';
    if (mayPay) {
      paypal.href = paypalUrl;
      paypal.removeAttribute('aria-disabled');
    } else {
      paypal.removeAttribute('href');
      paypal.setAttribute('aria-disabled', 'true');
    }

    let amount;
    if (quote && dollars) {
      try {
        const result = window.BiscuitRates.inrAmount(quote, dollars);
        if (/^(?:0|[1-9][0-9]*)\.[0-9]{2}$/.test(result) && result !== '0.00') amount = result;
      } catch {
        // The reference may expire while the page is in the background.
        retry.hidden = false;
        get('upi-rate-note').textContent = 'Refresh the rate to get the INR amount.';
      }
    }
    const awaitingRate = usd ? usd + ' in INR' : 'Enter a USD amount';
    get('upi-amount').textContent = amount ? displayInr.format(amount) + ' INR' : awaitingRate;
    upi.hidden = !amount;
    if (!amount || !mayPay) {
      upi.removeAttribute('href');
      upi.setAttribute('aria-disabled', 'true');
      return;
    }
    const params = new URLSearchParams({
      pa: get('upi-address').textContent, pn: 'Kaustubh Dalvi', am: amount, cu: 'INR'
    });
    params.set('tn', (memo || 'Bowl') + ' · ECB ' + quote.date);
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

  function normalizedUsd(value) {
    const text = value.trim();
    if (!/^(?:[0-9]+(?:\.[0-9]{0,2})?|\.[0-9]{1,2})$/.test(text)) return null;
    const [whole, fraction = ''] = text.split('.');
    const digits = whole.replace(/^0+/, '') || '0';
    if (digits.length > 9) return null;
    const amount = digits + '.' + fraction.padEnd(2, '0');
    return amount === '0.00' ? null : amount;
  }

  function checkoutUrl(edition) {
    const url = new URL(location.href);
    url.searchParams.delete('bowl');
    url.searchParams.delete('stamp');
    if (edition) url.searchParams.set('stamp', edition.radio.dataset.stamp);
    else url.searchParams.set('bowl', customAmount ?? bowlInput.value);
    url.hash = 'checkout';
    return url;
  }

  function stampClaimUrl(edition) {
    const url = new URL(picker.getAttribute('action'));
    url.searchParams.set('template', picker.querySelector('input[name="template"]').value);
    url.searchParams.set('stamp', edition.radio.value);
    return url.href;
  }

  function resetClaimNumber() {
    clearClaim();
    claimNumber = '';
    methods.forEach(method => { get(method + '-claim').value = ''; });
  }

  function showBowlAmount() {
    const error = customAmount ? '' : 'Enter US$0.01 to US$999,999,999.99 with up to two decimal places.';
    get('custom-bowl-error').textContent = error;
    bowlInput.setAttribute('aria-invalid', String(!customAmount));
    bowlInput.setCustomValidity(error);
    const url = new URL(bowlClaim);
    if (customAmount) {
      url.searchParams.set('amount', customAmount);
      claimLink.href = url.href;
    } else {
      claimLink.removeAttribute('href');
    }
    claimLink.hidden = !customAmount;
    document.querySelectorAll('[data-biscuit]').forEach(link => { link.href = checkoutUrl(null).href; });
  }

  function choose(edition, moveFocus = true) {
    if (chosenStamp !== edition) resetClaimNumber();
    chosenStamp = edition;
    bowlForm.hidden = Boolean(edition);
    get('payment-heading').textContent = edition ? 'Collect ' + edition.radio.value : 'Send a custom bowl';
    claimLink.textContent = edition ? 'Open a stamp claim ↗' : 'Open a bowl claim ↗';
    if (edition) {
      claimLink.hidden = false;
      claimLink.href = stampClaimUrl(edition);
    } else showBowlAmount();
    get('choose-biscuit').hidden = !edition;
    document.querySelectorAll('.claim-label').forEach(label => {
      label.textContent = edition ? 'GitHub claim # (required)' : 'GitHub claim # (optional)';
    });
    methods.forEach(method => { get(method + '-claim').required = Boolean(edition); });
    if (edition) {
      get('claim-instructions').textContent = 'Open a GitHub claim for this design. Check its issue number below, then send US$5 with the payment note shown.';
    } else {
      get('claim-instructions').innerHTML = bowlInstructions;
    }
    renderCheckout();
    if (moveFocus) {
      history.replaceState(null, '', checkoutUrl(edition));
      (edition ? get('payment-heading') : bowlInput).focus({ preventScroll: true });
      get('checkout').scrollIntoView({ block: 'start' });
    }
  }

  function prepareFaces(card) {
    const front = card.querySelector('.stamp-front');
    const back = card.querySelector('.stamp-back') || get('stamp-back-template').content.firstElementChild.cloneNode(true);
    front.after(back);
    return { card, front, back };
  }

  function showSide(preview, control, reversed) {
    preview.card.classList.toggle('is-flipped', reversed);
    control.setAttribute('aria-pressed', String(reversed));
    preview.front.inert = reversed;
    preview.front.setAttribute('aria-hidden', String(reversed));
    preview.back.inert = !reversed;
    preview.back.setAttribute('aria-hidden', String(!reversed));
  }

  function prepareGallery() {
    const cards = Array.from(get('stamp-previews').querySelectorAll('.stamp-item'));
    const editions = Array.from(picker.querySelectorAll('input[name="stamp"]'), radio => {
      const card = cards.find(article => article.dataset.stamp === radio.dataset.stamp);
      return { radio, ...prepareFaces(card) };
    });
    let preview;

    function showPreview(edition) {
      preview = edition;
      for (const entry of editions) {
        const selected = entry === edition;
        entry.radio.checked = selected;
        entry.card.hidden = !selected;
        entry.card.inert = !selected;
      }
      edition.card.querySelector('.stamp-caption').append(flip);
      flip.setAttribute('aria-label', 'Flip ' + edition.radio.value + ' stamp');
      flip.setAttribute('aria-controls', edition.card.querySelector('.stamp-stage').id);
      showSide(edition, flip, false);
    }

    for (const edition of editions) {
      edition.radio.addEventListener('change', () => {
        if (edition.radio.checked) showPreview(edition);
      });
    }
    flip.hidden = false;
    flip.addEventListener('click', () => showSide(preview, flip, flip.getAttribute('aria-pressed') === 'false'));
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
    return initial;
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

  const params = new URLSearchParams(location.search);
  if (params.has('bowl')) bowlInput.value = params.get('bowl');
  customAmount = normalizedUsd(bowlInput.value);
  if (customAmount) bowlInput.value = customAmount;
  const goldenFaces = prepareFaces(get('members-edition'));
  const goldenFlip = get('golden-flip');
  goldenFlip.hidden = false;
  goldenFlip.addEventListener('click', () => {
    showSide(goldenFaces, goldenFlip, goldenFlip.getAttribute('aria-pressed') === 'false');
  });
  const initialStamp = prepareGallery();
  choose(params.has('bowl') ? null : (initialStamp || null), false);

  function updateCustomAmount() {
    const amount = normalizedUsd(bowlInput.value);
    if (amount !== customAmount) resetClaimNumber();
    customAmount = amount;
    showBowlAmount();
    renderCheckout();
    history.replaceState(null, '', checkoutUrl(null));
  }
  bowlInput.addEventListener('input', updateCustomAmount);
  bowlInput.addEventListener('blur', () => {
    if (customAmount) bowlInput.value = customAmount;
  });
  bowlForm.addEventListener('submit', event => {
    event.preventDefault();
    updateCustomAmount();
    if (customAmount) bowlInput.value = customAmount;
    else bowlInput.reportValidity();
  });
  document.querySelectorAll('.method-claim').forEach(row => { row.hidden = false; });
  get('choose-biscuit').addEventListener('click', () => choose(null));
  document.querySelectorAll('[data-biscuit], #member-bowl').forEach(link => {
    if (link.hasAttribute('data-biscuit')) link.href = checkoutUrl(null).href;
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
