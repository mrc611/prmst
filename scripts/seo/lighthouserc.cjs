// Run from a dedicated artifacts directory with a pinned Lighthouse CI CLI.
const origin = new URL(process.env.STORE_SEO_ORIGIN || 'https://primestanki.ru');
const product = process.env.STORE_SEO_PRODUCT || '/#product/ps-001-01';
const chromeFlags = ['--no-first-run'];
if (process.env.STORE_SEO_PROXY) chromeFlags.push(`--proxy-server=${process.env.STORE_SEO_PROXY}`);

module.exports = {
  ci: {
    collect: {
      url: [new URL('/', origin).href, new URL(product, origin).href],
      numberOfRuns: 5,
      settings: {
        formFactor: 'mobile',
        throttlingMethod: 'simulate',
        throttling: { rttMs: 150, throughputKbps: 1638.4, cpuSlowdownMultiplier: 4 },
        screenEmulation: { mobile: true, width: 360, height: 640, deviceScaleFactor: 2.625 },
        chromeFlags: chromeFlags.join(' '),
        onlyCategories: ['performance'],
      },
    },
    // LHCI's built-in assertions strip hashes and group both legacy URLs
    // together. compare-lighthouse.py asserts each requested route separately.
  },
};
