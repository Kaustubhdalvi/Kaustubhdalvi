(() => {
  'use strict';

  const frankfurter = 'https://api.frankfurter.dev/v2/rates.csv?base=USD&quotes=INR&providers=ECB';
  const ecb = 'https://data-api.ecb.europa.eu/service/data/EXR/D.USD+INR.EUR.SP00.A?lastNObservations=1&detail=dataonly&format=csvdata';
  const referencePage = 'https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html';
  const day = 86400000;
  function decimalRatio(value) {
    const match = /^(\d+)(?:\.(\d+))?$/.exec(value);
    if (!match) throw Error('Invalid exchange rate.');
    const fraction = match[2] || '';
    const units = BigInt(match[1] + fraction);
    if (!units) throw Error('Invalid exchange rate.');
    return [units, 10n ** BigInt(fraction.length)];
  }

  function quote(date, inrPerUnit, usdPerUnit, source, url) {
    const published = Date.parse(date + 'T00:00:00Z');
    const today = Math.floor(Date.now() / day) * day;
    // Weekends and consecutive market holidays can separate two publishing days.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(published) ||
        new Date(published).toISOString().slice(0, 10) !== date ||
        published > today || today - published > 5 * day) {
      throw Error('No recent USD/INR reference rate.');
    }
    const [inr, inrScale] = decimalRatio(inrPerUnit);
    const [usd, usdScale] = decimalRatio(usdPerUnit);
    const numerator = inr * usdScale;
    const denominator = usd * inrScale;
    const rate = Number(inrPerUnit) / Number(usdPerUnit);
    if (!Number.isFinite(rate) || numerator * 100n < denominator) throw Error('Invalid exchange rate.');
    const result = {
      rate, numerator: String(numerator), denominator: String(denominator),
      date, source, url, expiresAt: published + 6 * day
    };
    return { ...result, amount: inrAmount(result, 1) };
  }

  async function read(url, parse) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const res = await fetch(url, {
        credentials: 'omit', cache: 'no-cache', signal: controller.signal
      });
      if (!res.ok) throw Error('Rate service unavailable.');
      return await parse(res);
    } finally {
      clearTimeout(timer);
    }
  }

  async function fromFrankfurter(res) {
    // CSV preserves every decimal supplied by the provider.
    const [header, pair, ...extra] = (await res.text()).trim().split(/\r?\n/);
    const [date, base, currency, rate] = (pair || '').split(',');
    if (header !== 'date,base,quote,rate' || extra.length || base !== 'USD' || currency !== 'INR') {
      throw Error('Unexpected currency pair.');
    }
    return quote(date, rate, '1', 'ECB via Frankfurter', frankfurter);
  }

  async function fromEcb(res) {
    // ECB's dataonly CSV contains codes, ISO dates and numeric values.
    const [header, ...rows] = (await res.text()).trim().split(/\r?\n/);
    const columns = header.split(',');
    const values = new Map();
    for (const row of rows) {
      const fields = row.split(',');
      const key = fields[columns.indexOf('KEY')];
      values.set(key, {
        date: fields[columns.indexOf('TIME_PERIOD')],
        rate: fields[columns.indexOf('OBS_VALUE')]
      });
    }
    const usd = values.get('EXR.D.USD.EUR.SP00.A');
    const inr = values.get('EXR.D.INR.EUR.SP00.A');
    if (!usd || !inr || usd.date !== inr.date) {
      throw Error('Incomplete ECB cross rate.');
    }
    return quote(inr.date, inr.rate, usd.rate, 'ECB', referencePage);
  }

  async function getInrQuote() {
    try {
      return await read(frankfurter, fromFrankfurter);
    } catch {
      try {
        return await read(ecb, fromEcb);
      } catch (error) {
        // Verified Friday closing reference. Stop using it at the next scheduled release.
        const expiresAt = Date.parse('2026-11-30T15:00:00Z');
        if (Date.now() >= expiresAt) throw error;
        return { ...quote('2026-11-27', '101.9040', '1.0957', 'ECB (last verified)', referencePage), expiresAt };
      }
    }
  }

  function inrAmount(quote, dollars) {
    if (!Number.isFinite(quote?.expiresAt) || Date.now() >= quote.expiresAt) {
      throw Error('The USD/INR quote has expired.');
    }
    if ((typeof dollars !== 'number' && typeof dollars !== 'string') ||
        !/^(?:\d+|\d*\.\d{1,2})$/.test(dollars)) {
      throw Error('Enter a USD amount with up to two decimal places.');
    }
    const [whole, fraction = ''] = String(dollars).split('.');
    const cents = BigInt((whole || '0') + fraction.padEnd(2, '0'));
    if (!cents) throw Error('The amount must be at least one US cent.');

    const [numerator, denominator] = quote.numerator === undefined
      ? decimalRatio(quote.rate)
      : [BigInt(quote.numerator), BigInt(quote.denominator)];
    if (numerator <= 0n || denominator <= 0n) throw Error('Invalid exchange rate.');
    // USD cents × (INR / USD) gives paise. Round half up once, at the end.
    const rounded = (2n * cents * numerator + denominator) / (2n * denominator);
    return String(rounded / 100n) + '.' + String(rounded % 100n).padStart(2, '0');
  }

  window.BiscuitRates = { getInrQuote, inrAmount };
})();
