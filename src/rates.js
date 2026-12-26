'use strict';

// All store prices are stored in XOF (FCFA). The storefront converts them to the
// shopper's local currency using units of that currency per 1 XOF.
const RATES_URL = 'https://open.er-api.com/v6/latest/XOF';
const LIVE_TTL_MS = 12 * 60 * 60 * 1000;
const FALLBACK_TTL_MS = 30 * 60 * 1000;

// Snapshot of open.er-api.com (XOF base, 26 Dec 2026) used when the live feed is unreachable.
const FALLBACK_RATES = {"AED":0.005991,"AFN":0.109139,"ALL":0.136743,"AMD":0.583385,"ANG":0.00292,"AOA":1.550131,"ARS":2.658705,"AUD":0.002503,"AWG":0.00292,"AZN":0.002772,"BAM":0.002982,"BBD":0.003262,"BDT":0.203767,"BGN":0.002982,"BHD":0.000613,"BIF":4.914262,"BMD":0.001631,"BND":0.002119,"BOB":0.01902,"BRL":0.009215,"BSD":0.001631,"BTN":0.151612,"BWP":0.024374,"BYN":0.004889,"BZD":0.003262,"CAD":0.002341,"CDF":3.77119,"CHF":0.001409,"CLF":0.000042,"CLP":1.652482,"CNH":0.010904,"CNY":0.010904,"COP":5.558135,"CRC":0.722259,"CUP":0.039148,"CVE":0.168098,"CZK":0.037295,"DJF":0.289895,"DKK":0.011394,"DOP":0.098984,"DZD":0.228396,"EGP":0.087919,"ERN":0.024468,"ETB":0.283376,"EUR":0.001524,"FJD":0.003783,"FKP":0.001275,"FOK":0.011392,"GBP":0.001277,"GEL":0.004216,"GGP":0.001275,"GHS":0.019703,"GIP":0.001275,"GMD":0.12208,"GNF":14.584867,"GTQ":0.012466,"GYD":0.341446,"HKD":0.012792,"HNL":0.043722,"HRK":0.011486,"HTG":0.213765,"HUF":0.557857,"IDR":30.041599,"ILS":0.00538,"IMP":0.001275,"INR":0.151501,"IQD":2.465071,"IRR":3329.330233,"ISK":0.207073,"JEP":0.001275,"JMD":0.258859,"JOD":0.001157,"JPY":0.264159,"KES":0.212114,"KGS":0.142578,"KHR":6.649204,"KID":0.002502,"KMF":0.75,"KRW":2.180276,"KWD":0.000507,"KYD":0.001359,"KZT":0.749648,"LAK":36.387564,"LBP":145.990563,"LKR":0.543823,"LRD":0.262361,"LSL":0.028929,"LYD":0.010662,"MAD":0.01679,"MDL":0.030602,"MGA":7.530653,"MKD":0.093549,"MMK":3.415419,"MNT":5.894704,"MOP":0.013169,"MRU":0.067039,"MUR":0.077012,"MVR":0.025168,"MWK":2.848512,"MXN":0.032428,"MYR":0.006782,"MZN":0.104403,"NAD":0.028929,"NGN":2.268659,"NIO":0.059928,"NOK":0.016241,"NPR":0.242579,"NZD":0.003028,"OMR":0.000627,"PAB":0.001631,"PEN":0.005688,"PGK":0.007369,"PHP":0.104443,"PKR":0.450746,"PLN":0.006746,"PYG":10.091189,"QAR":0.005937,"RON":0.008154,"RSD":0.179659,"RUB":0.133978,"RWF":2.425148,"SAR":0.006117,"SBD":0.013358,"SCR":0.023848,"SDG":0.728155,"SEK":0.017123,"SGD":0.00212,"SHP":0.001275,"SLE":0.038265,"SLL":38.265025,"SOS":0.930644,"SRD":0.06087,"SSP":10.170898,"STN":0.03735,"SYP":0.198354,"SZL":0.028929,"THB":0.055307,"TJS":0.015095,"TMT":0.005711,"TND":0.005088,"TOP":0.003956,"TRY":0.084223,"TTD":0.011228,"TVD":0.002502,"TWD":0.053808,"TZS":4.564661,"UAH":0.073204,"UGX":6.991016,"USD":0.001631,"UYU":0.067501,"UZS":19.674865,"VES":1.544049,"VND":42.363772,"VUV":0.200362,"WST":0.004617,"XAF":1,"XCD":0.004404,"XCG":0.00292,"XDR":0.001226,"XOF":1,"XPF":0.18192,"YER":0.385052,"ZAR":0.028952,"ZMW":0.037048,"ZWG":0.042992,"ZWL":0.042938};

let cache = { rates: null, at: 0, live: false };
let pending = null;

function cleanRates(source) {
  const out = {};
  for (const [code, value] of Object.entries(source || {})) {
    const rate = Number(value);
    if (/^[A-Z]{3}$/.test(code) && Number.isFinite(rate) && rate > 0) out[code] = rate;
  }
  return out;
}

async function getExchangeRates() {
  const ttl = cache.live ? LIVE_TTL_MS : FALLBACK_TTL_MS;
  if (cache.rates && Date.now() - cache.at < ttl) return cache.rates;
  if (!pending) {
    pending = (async () => {
      let live = {};
      try {
        const res = await fetch(RATES_URL, { signal: AbortSignal.timeout(5000) });
        if (res.ok) {
          const data = await res.json();
          if (data && data.result === 'success' && data.rates) live = cleanRates(data.rates);
        }
      } catch (err) {
        console.error('[SIDJONG rates]', err.message);
      }
      cache = { rates: { XOF: 1, ...FALLBACK_RATES, ...live }, at: Date.now(), live: Object.keys(live).length > 0 };
      return cache.rates;
    })().finally(() => {
      pending = null;
    });
  }
  return pending;
}

module.exports = { getExchangeRates };
